import { stockWeightKg } from "../../lib/barcodes";
import type { Db } from "../db/connection";
import { getCooldown, startCooldown, startsCooldown } from "./cooldown";
import { isPriorityPaused, isSendingPaused } from "./pause";
import { readSetting, writeSetting } from "../settings";
import { OdataError, OdataHttp } from "./odata";
import { deleteReceiptLine, postReceiptLine } from "./write";
import { getPriorityConnection, readPriorityCredentials } from "./settings";
import {
  PriorityError,
  type PriorityClient,
  type PriorityItem,
  type PriorityOrder,
  type PriorityStockBox,
  type PriorityWarehouse,
  type ReceiveBoxInput,
  type RemoveBoxInput,
} from "./types";

const PAGE = 500;
/** The statuses of a receipt document that is still open for boxes (a draft, or to be done). */
const OPEN_STATUSES = ["טיוטא", "טיוטה", "לביצוע"];
/** How much of a box's barcode the stock list keeps. */
const LOT_LENGTH = 16;
const MAX_PAGES = 100;
/** Pages ask Priority only this often; the factory's own program uses the same API. */
const KEEP_MS = 60_000;
/** An answer older than KEEP_MS but younger than this is still shown while a new one is fetched. */
const STALE_MS = 30 * 60_000;
/** When Priority cannot be asked, an answer up to this old is shown rather than nothing. */
const LAST_RESORT_MS = 24 * 60 * 60_000;
/**
 * While the program is in use, what was asked for lately is refreshed this often by itself. Every
 * read counts against Priority's allowance of API reads (shared with the factory's own program).
 */
const WARM_EVERY_MS = 15 * 60_000;
/** ...and only while someone used it in the last two hours: nothing is read through the night. */
const WARM_WHILE_MS = 2 * 60 * 60_000;
/** The catalog changes seldom: it is read again after six hours (or with the refresh button). */
const ITEMS_KEEP_MS = 6 * 60 * 60_000;
/** Boxes sent from here are shown in the stock until a reading of Priority's stock has them. */
const SENT_SHOWN_MS = 2 * 60 * 60_000;

type Row = Record<string, unknown>;

/** The answers also kept in the database (see ask): the catalog. */
const SAVED_FORMS = ["LOGPART"];
const savedKey = (key: string) => `priority.saved.${key.split("|")[0]}.${key.length}`;

/**
 * The stock lines (one per box), kept in the database. After a full reading, only the lines
 * Priority dated since the last reading are asked again, and merged in by the box's own number
 * (ACT). Priority does not date a line anew when its box leaves, so a box that left can stay
 * shown until the next full reading, once a day.
 */
const STOCK_KEY = "priority.stock";
const STOCK_SELECT = "ACT,ACTNAME,PARTNAME,PARTDES,WARHSNAME,BALANCE,TOPP_EXPIRYDATE,LASTDATE";
const STOCK_IN_HAND = "BALANCE gt 0";
const STOCK_FULL_EVERY_MS = 24 * 60 * 60_000;
/** How far back, before the last reading, lines are asked again (Priority keeps a day, no time). */
const STOCK_OVERLAP_DAYS = 1;
/** Where the stock was kept before (the whole list each time), read once after the change. */
const OLD_STOCK_KEY = savedKey(
  "PARTBAL|ACTNAME,PARTNAME,PARTDES,WARHSNAME,BALANCE,TOPP_EXPIRYDATE,LASTDATE|BALANCE gt 0|",
);

interface StockCache {
  /** When the last reading started. */
  syncedAt: string;
  /** When everything was last read. */
  fullAt: string;
  rows: Row[];
}

/** A stock line's box number in Priority, or null when Priority did not give it. */
function boxId(row: Row): string | null {
  const id = row.ACT;
  return typeof id === "number" || (typeof id === "string" && id.trim()) ? String(id) : null;
}

/**
 * The stock kept, with the lines read since: a line read again replaces every kept line of the
 * same box (a box moved to another room is one box), and a line at 0 is a box that is gone.
 */
export function mergeStock(kept: readonly Row[], changed: readonly Row[]): Row[] {
  const ids = new Set(changed.map(boxId).filter((id) => id !== null));
  return [
    ...kept.filter((row) => {
      const id = boxId(row);
      return id === null || !ids.has(id);
    }),
    ...changed.filter((row) => number(row.BALANCE) > 0),
  ];
}

/** The question for the stock lines Priority dated since the last reading, as an OData filter. */
export function stockToAsk(stored: StockCache): string {
  const since = new Date(Date.parse(stored.syncedAt) - STOCK_OVERLAP_DAYS * 24 * 60 * 60_000);
  return `LASTDATE ge ${since.toISOString().slice(0, 10)}T00:00:00Z`;
}

/**
 * The receipt documents with their box lines, kept in the database. After the first full reading,
 * only what can still change is asked again: the open documents, the ones of the last few days,
 * and the ones that were open last time (to see them closed). Once a week everything is read again.
 */
const DOCS_KEY = "priority.documents";
const DOCS_SELECT = "DOCNO,CURDATE,WARHSNAME,WARHSDES,ASSCODESTATUS";
const DOCS_EXPAND = "TRANSORDER_H_SUBFORM($select=PARTNAME,TQUANT,TOPALLETNAME,TOACTNAME)";
/** How far back, before the last reading, documents are asked again (a date may be set late). */
const DOCS_OVERLAP_DAYS = 3;
const DOCS_FULL_EVERY_MS = 7 * 24 * 60 * 60_000;
/** At most this many documents kept as open are asked about by number. */
const DOCS_OPEN_ASKED = 60;

interface DocumentsCache {
  /** When the last reading started. */
  syncedAt: string;
  /** When everything was last read. */
  fullAt: string;
  docs: Record<string, Row>;
}

/**
 * The full barcode of each stock line, from the receipt lines with the same item and lot prefix.
 * First every stock line takes a receipt line of exactly its weight. Then a stock line still
 * without one takes the only receipt line left for its item and prefix, even at another weight:
 * Priority rounds the stock of an item kept in whole units (7.8 kg shows as 8). When several are
 * left the right one cannot be told, so the line keeps the short number Priority shows.
 */
export function matchFullBarcodes(
  stock: readonly { key: string; weight: string; short: string }[],
  receipts: ReadonlyMap<string, readonly { full: string; weight: string }[]>,
): string[] {
  const unused = new Map([...receipts].map(([key, lines]) => [key, [...lines]]));
  const take = (key: string, pick: (lines: { full: string; weight: string }[]) => number) => {
    const lines = unused.get(key);
    const at = lines ? pick(lines) : -1;
    return at >= 0 ? lines!.splice(at, 1)[0].full : null;
  };
  const found = stock.map((line) =>
    take(line.key, (l) => l.findIndex((r) => r.weight === line.weight)),
  );
  // Only one stock line and one receipt line left for a key: they are the same box.
  const waiting = new Map<string, number>();
  stock.forEach((line, i) => {
    if (found[i] === null) waiting.set(line.key, (waiting.get(line.key) ?? 0) + 1);
  });
  return stock.map(
    (line, i) =>
      found[i] ??
      (waiting.get(line.key) === 1 ? take(line.key, (l) => (l.length === 1 ? 0 : -1)) : null) ??
      line.short,
  );
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const number = (value: unknown): number => (typeof value === "number" ? value : 0);
/** "2026-10-22T00:00:00Z" becomes "2026-10-22". */
const day = (value: unknown): string => text(value).slice(0, 10);

/**
 * Reads items, warehouses and stock from the real Priority (read only). Orders and writing boxes
 * are not live yet: orders come from the stand-in, and a write is refused so a box is never
 * pretended to be sent. Never retries a refusal by itself: after one, Priority is left alone.
 */
export class LiveReadPriorityClient implements PriorityClient {
  private readonly kept = new Map<string, { at: number; rows: Promise<Row[]> }>();
  private readonly refreshing = new Map<string, Promise<Row[]>>();
  /** The receipt documents (see DocumentsCache), as last read, and when. */
  private docs: { at: number; cache: DocumentsCache } | null = null;
  private docsRun: Promise<DocumentsCache> | null = null;
  private docsAskedAt = 0;
  /** Set when Priority would not take a date in the question about documents. */
  private dateRefused = false;
  /** The stock lines (see StockCache), as last read, and when. */
  private stock: { at: number; cache: StockCache } | null = null;
  private stockRun: Promise<StockCache> | null = null;
  private stockAskedAt = 0;
  /** Set when Priority would not take a date in the question about stock. */
  private stockDateRefused = false;
  /** Boxes sent to Priority from here, shown in the stock until Priority's stock is read again. */
  private readonly sent = new Map<string, { box: PriorityStockBox; at: number }>();
  /** Boxes taken out of Priority from here, hidden from a stock read before they were taken. */
  private readonly takenOut = new Map<string, number>();
  /** What was asked for and when, so the answers can be kept fresh without anyone waiting. */
  private readonly asked = new Map<
    string,
    { at: number; args: [string, string, string | undefined, string | undefined] }
  >();

  constructor(
    private readonly db: Db,
    private readonly secret: () => string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async ask(
    form: string,
    select: string,
    filter?: string,
    expand?: string,
  ): Promise<Row[]> {
    const key = `${form}|${select}|${filter ?? ""}|${expand ?? ""}`;
    this.asked.set(key, { at: Date.now(), args: [form, select, filter, expand] });
    const hit = this.kept.get(key);
    const age = hit ? Date.now() - hit.at : Infinity;
    const keep = form === "LOGPART" ? ITEMS_KEEP_MS : KEEP_MS;
    if (hit && age < keep) return hit.rows;
    // An older answer is shown at once while a fresh one is fetched for the next page.
    if (hit && age < Math.max(STALE_MS, keep * 2)) {
      void this.refresh(key, form, select, filter, expand).catch(() => {});
      return hit.rows;
    }
    try {
      const rows = await this.refresh(key, form, select, filter, expand);
      // The catalog and the stock are kept in the database as well, to show after a restart
      // while Priority cannot be asked (paused, or its allowance used up).
      if (SAVED_FORMS.includes(form))
        void writeSetting(this.db, savedKey(key), { at: Date.now(), rows }, null).catch(() => {});
      return rows;
    } catch (error) {
      // Priority cannot be asked now: the last answer, even an old one, beats an empty screen.
      if (error instanceof PriorityError && error.code === "UNAVAILABLE") {
        if (hit && age < LAST_RESORT_MS) return hit.rows;
        const saved = (await readSetting<{ at: number; rows: Row[] }>(this.db, savedKey(key)))
          ?.value;
        if (saved) {
          this.kept.set(key, { at: saved.at, rows: Promise.resolve(saved.rows) });
          return saved.rows;
        }
      }
      throw error;
    }
  }

  /**
   * Keeps the answers fresh in the background (every few minutes), so a page opened after a quiet
   * night or a quiet morning shows the stock at once instead of waiting for Priority. Only what
   * was asked for in the last day and a half is refreshed, so an unused system leaves Priority alone.
   * A refusal still starts the rest (nothing is asked while it lasts). Returns a function that stops it.
   */
  private forgotAt = 0;

  /**
   * Drops the kept answers, so the next page asks Priority itself (the refresh button). At most
   * once every 30 seconds: pressing it again sooner keeps the answer just fetched.
   */
  forget(): void {
    if (Date.now() - this.forgotAt < 30_000) return;
    this.forgotAt = Date.now();
    // Marked old rather than dropped: the next page asks Priority and waits for it, but if
    // Priority cannot be asked, the last answer is still there to show.
    for (const [key, entry] of this.kept) {
      const keep = key.startsWith("LOGPART|") ? ITEMS_KEEP_MS : KEEP_MS;
      this.kept.set(key, {
        ...entry,
        at: Math.min(entry.at, Date.now() - Math.max(STALE_MS, keep * 2)),
      });
    }
    if (this.docs) this.docs = { ...this.docs, at: 0 };
    if (this.stock) this.stock = { ...this.stock, at: 0 };
  }

  keepWarm(everyMs = WARM_EVERY_MS): () => void {
    const timer = setInterval(() => {
      for (const [key, { at, args }] of this.asked) {
        if (Date.now() - at > WARM_WHILE_MS) continue;
        // The catalog is read again only when it is six hours old.
        const kept = this.kept.get(key);
        if (args[0] === "LOGPART" && kept && Date.now() - kept.at < ITEMS_KEEP_MS) continue;
        void this.refresh(key, ...args).catch(() => {});
      }
      if (Date.now() - this.docsAskedAt <= WARM_WHILE_MS) void this.syncDocuments().catch(() => {});
      if (Date.now() - this.stockAskedAt <= WARM_WHILE_MS) void this.syncStock().catch(() => {});
    }, everyMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  private async refresh(
    key: string,
    form: string,
    select: string,
    filter?: string,
    expand?: string,
  ): Promise<Row[]> {
    const pending = this.refreshing.get(key);
    if (pending) return pending;
    const rows = this.fetchAll(form, select, filter, expand);
    const run = rows.then(
      (value) => {
        this.kept.set(key, { at: Date.now(), rows });
        this.refreshing.delete(key);
        return value;
      },
      (error) => {
        this.refreshing.delete(key);
        throw error;
      },
    );
    this.refreshing.set(key, run);
    return run;
  }

  private async fetchAll(
    form: string,
    select: string,
    filter?: string,
    expand?: string,
  ): Promise<Row[]> {
    const credentials = readPriorityCredentials(
      await getPriorityConnection(this.db),
      this.secret(),
    );
    if (!credentials) throw new PriorityError("UNAVAILABLE");
    // Paused in the settings: Priority is not called at all.
    if (await isPriorityPaused(this.db)) throw new PriorityError("UNAVAILABLE", "PAUSED");
    // While Priority is being left alone, every read is "not answering right now", with the
    // reason it is being left alone kept for the connection test.
    const cooldown = await getCooldown(this.db);
    if (cooldown) throw new PriorityError("UNAVAILABLE", cooldown.code);
    const http = new OdataHttp(credentials, this.fetchImpl);
    const all: Row[] = [];
    try {
      for (let page = 0; page < MAX_PAGES; page++) {
        const query: Record<string, string> = {
          $select: select,
          $top: String(PAGE),
          $skip: String(page * PAGE),
        };
        if (filter) query.$filter = filter;
        if (expand) query.$expand = expand;
        const data = await http.get<{ value?: Row[] }>(form, query);
        const rows = Array.isArray(data.value) ? data.value : [];
        all.push(...rows);
        if (rows.length < PAGE) break;
      }
    } catch (error) {
      if (error instanceof OdataError) {
        if (startsCooldown(error.code)) {
          // Turned away (too many reads, a wrong key): left alone for a while, and to the screens
          // it is the same as Priority not answering.
          await startCooldown(this.db, error.code);
          throw new PriorityError("UNAVAILABLE", error.code);
        }
        throw new PriorityError(error.code);
      }
      throw error;
    }
    return all;
  }

  async getItems(): Promise<PriorityItem[]> {
    const rows = await this.ask(
      "LOGPART",
      "PARTNAME,PARTDES,EPARTDES,BARCODE,FAMILYDES,PRIZ_WKARTON,PRIZ_LABTEXT,STATDES,INVFLAG",
    );
    return rows
      .filter((row) => text(row.PARTNAME) && text(row.STATDES) === "פעיל")
      .map((row) => ({
        itemNumber: text(row.PARTNAME),
        name: text(row.PARTDES),
        nameEn: text(row.EPARTDES),
        barcode: text(row.BARCODE),
        category: text(row.FAMILYDES),
        weightKg: number(row.PRIZ_WKARTON) > 0 ? number(row.PRIZ_WKARTON) : null,
        // The dates of a box come from its order; no shelf-life days are kept on the item.
        shelfLifeDays: 0,
        storageText: text(row.PRIZ_LABTEXT),
        packingCode: "",
        origin: "",
        inventoryManaged: text(row.INVFLAG) === "Y",
      }))
      .sort((a, b) => a.itemNumber.localeCompare(b.itemNumber));
  }

  /**
   * The receipt documents with their box lines, from the copy kept in the database, brought up to
   * date with only what can have changed (see DocumentsCache). Shared by the orders, the rooms, the
   * full barcodes and the used lots, so Priority is asked about documents once, not once for each.
   */
  private async documents(fresh = false): Promise<Row[]> {
    this.docsAskedAt = Date.now();
    const age = this.docs ? Date.now() - this.docs.at : Infinity;
    if (!fresh && this.docs && age < KEEP_MS) return Object.values(this.docs.cache.docs);
    if (!fresh && this.docs && age < STALE_MS) {
      void this.syncDocuments().catch(() => {});
      return Object.values(this.docs.cache.docs);
    }
    try {
      return Object.values((await this.syncDocuments()).docs);
    } catch (error) {
      // Priority cannot be asked now: the copy kept (here, or in the database) is shown.
      if (error instanceof PriorityError && error.code === "UNAVAILABLE") {
        const kept =
          this.docs?.cache ?? (await readSetting<DocumentsCache>(this.db, DOCS_KEY))?.value;
        if (kept) return Object.values(kept.docs);
      }
      throw error;
    }
  }

  /** One reading of the documents: everything the first time (and weekly), else only what can change. */
  private syncDocuments(): Promise<DocumentsCache> {
    if (this.docsRun) return this.docsRun;
    const run = (async () => {
      const started = new Date();
      const stored =
        this.docs?.cache ?? (await readSetting<DocumentsCache>(this.db, DOCS_KEY))?.value ?? null;
      const due = !stored || started.getTime() - Date.parse(stored.fullAt) > DOCS_FULL_EVERY_MS;
      let docs: Record<string, Row>;
      let fullAt: string;
      if (due) {
        docs = {};
        fullAt = started.toISOString();
        for (const row of await this.fetchAll("DOCUMENTS_H", DOCS_SELECT, undefined, DOCS_EXPAND))
          if (text(row.DOCNO)) docs[text(row.DOCNO)] = row;
      } else {
        docs = { ...stored.docs };
        fullAt = stored.fullAt;
        let rows: Row[];
        try {
          rows = await this.fetchAll(
            "DOCUMENTS_H",
            DOCS_SELECT,
            documentsToAsk(stored, started, !this.dateRefused),
            DOCS_EXPAND,
          );
        } catch (error) {
          // Should Priority not take the date in the question, it is asked without it (open and
          // lately-open documents only), and not tried again with it.
          if (!(error instanceof PriorityError) || error.code !== "BAD_REQUEST" || this.dateRefused)
            throw error;
          console.warn("[priority] the documents could not be asked by date; asking without it");
          this.dateRefused = true;
          rows = await this.fetchAll(
            "DOCUMENTS_H",
            DOCS_SELECT,
            documentsToAsk(stored, started, false),
            DOCS_EXPAND,
          );
        }
        for (const row of rows) if (text(row.DOCNO)) docs[text(row.DOCNO)] = row;
      }
      const cache: DocumentsCache = { syncedAt: started.toISOString(), fullAt, docs };
      await writeSetting(this.db, DOCS_KEY, cache, null);
      this.docs = { at: Date.now(), cache };
      return cache;
    })();
    this.docsRun = run;
    void run.then(
      () => (this.docsRun = null),
      () => (this.docsRun = null),
    );
    return run;
  }

  /**
   * The form WAREHOUSES is not open to the API, so the rooms are gathered from the screens that
   * name them: the stock lines and the receipt documents, which also carry the room's description.
   * A room that has never had stock or a document cannot be seen this way.
   */
  async getWarehouses(): Promise<PriorityWarehouse[]> {
    const [stock, documents] = await Promise.all([this.stockRows(), this.documents()]);
    const names = new Map<string, string>();
    for (const row of documents) {
      const code = text(row.WARHSNAME);
      if (code && !names.get(code)) names.set(code, text(row.WARHSDES));
    }
    for (const row of stock) {
      const code = text(row.WARHSNAME);
      if (code && !names.has(code)) names.set(code, "");
    }
    return [...names.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, description]) => ({ code, name: description || code }));
  }

  /**
   * The stock lines, from the copy kept, brought up to date with only the lines Priority dated
   * since the last reading (see StockCache).
   */
  private async stockRows(): Promise<Row[]> {
    this.stockAskedAt = Date.now();
    const age = this.stock ? Date.now() - this.stock.at : Infinity;
    if (this.stock && age < KEEP_MS) return this.stock.cache.rows;
    if (this.stock && age < STALE_MS) {
      void this.syncStock().catch(() => {});
      return this.stock.cache.rows;
    }
    try {
      return (await this.syncStock()).rows;
    } catch (error) {
      // Priority cannot be asked now: the copy kept (here, or in the database) is shown.
      if (error instanceof PriorityError && error.code === "UNAVAILABLE") {
        const kept =
          this.stock?.cache.rows ??
          (await readSetting<StockCache>(this.db, STOCK_KEY))?.value.rows ??
          (await readSetting<{ rows: Row[] }>(this.db, OLD_STOCK_KEY))?.value.rows;
        if (kept) return kept;
      }
      throw error;
    }
  }

  /** One reading of the stock: everything the first time (and daily), else only what was dated since. */
  private syncStock(): Promise<StockCache> {
    if (this.stockRun) return this.stockRun;
    const run = (async () => {
      const started = new Date();
      const stored =
        this.stock?.cache ?? (await readSetting<StockCache>(this.db, STOCK_KEY))?.value ?? null;
      const due =
        !stored ||
        this.stockDateRefused ||
        started.getTime() - Date.parse(stored.fullAt) > STOCK_FULL_EVERY_MS;
      let rows: Row[] | null = null;
      let fullAt = stored?.fullAt ?? started.toISOString();
      if (!due && stored) {
        try {
          rows = mergeStock(
            stored.rows,
            await this.fetchAll("PARTBAL", STOCK_SELECT, stockToAsk(stored)),
          );
        } catch (error) {
          // Should Priority not take the date in the question, the whole stock is read instead,
          // and the date is not tried again.
          if (!(error instanceof PriorityError) || error.code !== "BAD_REQUEST") throw error;
          console.warn("[priority] the stock could not be asked by date; reading all of it");
          this.stockDateRefused = true;
        }
      }
      if (rows === null) {
        rows = (await this.fetchAll("PARTBAL", STOCK_SELECT, STOCK_IN_HAND)).filter(
          (row) => number(row.BALANCE) > 0,
        );
        fullAt = started.toISOString();
        // How many boxes the change readings had kept that Priority no longer has: those that
        // left without Priority dating their line anew.
        if (stored) {
          const now = new Set(rows.map(boxId));
          const missed = stored.rows.filter((row) => !now.has(boxId(row))).length;
          if (missed > 0)
            console.info(`[priority] full stock reading: ${missed} boxes had gone since`);
        }
      }
      const cache: StockCache = { syncedAt: started.toISOString(), fullAt, rows };
      await writeSetting(this.db, STOCK_KEY, cache, null);
      this.stock = { at: Date.now(), cache };
      return cache;
    })();
    this.stockRun = run;
    void run.then(
      () => (this.stockRun = null),
      () => (this.stockRun = null),
    );
    return run;
  }

  /** When the stock now shown was read from Priority (0 when it has not been). */
  private stockReadAt(): number {
    return this.stock ? Date.parse(this.stock.cache.syncedAt) : 0;
  }

  /**
   * The lot numbers (the first 16 characters of a box barcode) Priority already has: in stock now,
   * or on any receipt document, and the boxes just sent from here. A new box must never get one.
   */
  async getUsedLots(): Promise<string[]> {
    const [stock, documents] = await Promise.all([this.stockRows(), this.documents()]);
    const lots = new Set<string>();
    for (const row of stock)
      if (text(row.ACTNAME)) lots.add(text(row.ACTNAME).slice(0, LOT_LENGTH));
    for (const document of documents) {
      const lines = document.TRANSORDER_H_SUBFORM;
      if (!Array.isArray(lines)) continue;
      for (const line of lines as Row[]) {
        const full = text(line.TOPALLETNAME) || text(line.TOACTNAME);
        if (full) lots.add(full.slice(0, LOT_LENGTH));
      }
    }
    for (const barcode of this.sent.keys()) lots.add(barcode.slice(0, LOT_LENGTH));
    return [...lots];
  }

  /** The receipt document a box (by its full barcode) is on, or null when no document has it. */
  async findBoxDocument(barcode: string): Promise<string | null> {
    // Asked fresh (only the documents that can have changed): the answer decides what is deleted.
    for (const document of await this.documents(true)) {
      const lines = document.TRANSORDER_H_SUBFORM;
      if (!Array.isArray(lines)) continue;
      if ((lines as Row[]).some((line) => text(line.TOPALLETNAME) === barcode))
        return text(document.DOCNO) || null;
    }
    return null;
  }

  /**
   * The stock list keeps only the first 16 characters of a box's barcode, so every box of one
   * lot looks the same there. The full barcode is on the goods receipt line (TOPALLETNAME), found
   * here by item and lot prefix, with the weight the line was received with.
   */
  private async fullBarcodes(): Promise<Map<string, { full: string; weight: string }[]>> {
    const found = new Map<string, { full: string; weight: string }[]>();
    let documents: Row[];
    try {
      documents = await this.documents();
    } catch (error) {
      // Without the receipt lines the short number is still better than no stock at all.
      if (error instanceof PriorityError && error.code !== "AUTH_FAILED") {
        console.warn(`[priority] the receipt lines could not be read (${error.code})`);
        return found;
      }
      throw error;
    }
    for (const document of documents) {
      const lines = document.TRANSORDER_H_SUBFORM;
      if (!Array.isArray(lines)) continue;
      for (const line of lines as Row[]) {
        const full = text(line.TOPALLETNAME) || text(line.TOACTNAME);
        const part = text(line.PARTNAME);
        if (!full || !part) continue;
        const key = `${part}|${full.slice(0, LOT_LENGTH)}`;
        const weight = number(line.TQUANT).toFixed(2);
        found.set(key, [...(found.get(key) ?? []), { full, weight }]);
      }
    }
    return found;
  }

  async getStockBoxes(): Promise<PriorityStockBox[]> {
    const [all, full] = await Promise.all([this.stockRows(), this.fullBarcodes()]);
    // Only lines with a quantity are boxes in stock; a line at 0 is a box that is gone. Priority is
    // asked for those alone, and the answer is checked again here.
    const rows = all.filter(
      (row) => text(row.ACTNAME) && text(row.PARTNAME) && number(row.BALANCE) > 0,
    );
    const boxes = matchFullBarcodes(
      rows.map((row) => ({
        key: `${text(row.PARTNAME)}|${text(row.ACTNAME).slice(0, LOT_LENGTH)}`,
        weight: number(row.BALANCE).toFixed(2),
        short: text(row.ACTNAME),
      })),
      full,
    ).map((barcode, index) => {
      const row = rows[index];
      return {
        barcode,
        itemNumber: text(row.PARTNAME),
        itemName: text(row.PARTDES),
        itemNameEn: "",
        warehouseCode: text(row.WARHSNAME),
        // Priority keeps whole numbers for an item counted in pieces: the barcode has the real weight.
        weightKg: stockWeightKg(barcode, number(row.BALANCE)),
        expiryDate: day(row.TOPP_EXPIRYDATE),
        enteredDate: day(row.LASTDATE),
      };
    });
    return withChanges(boxes, this.stockReadAt(), this.sent, this.takenOut);
  }

  /**
   * The open receipt documents in Priority: the ones still a draft or waiting to be done. A box is
   * recorded under the document whose number is the certificate number on its item label, in that
   * document's storage room. The vendor document is the one chosen in the settings.
   */
  async getOrders(): Promise<PriorityOrder[]> {
    const [rows, vendor] = await Promise.all([
      this.documents(),
      readSetting<string>(this.db, "receiving.vendorOrder"),
    ]);
    return rows
      .filter((row) => text(row.DOCNO))
      .map((row) => ({
        docno: text(row.DOCNO),
        kind:
          text(row.DOCNO) === (vendor?.value ?? "") ? ("vendor" as const) : ("production" as const),
        itemNumber: null,
        date: day(row.CURDATE),
        status: OPEN_STATUSES.includes(text(row.ASSCODESTATUS)) ? "open" : text(row.ASSCODESTATUS),
        warehouseCode: text(row.WARHSNAME) || undefined,
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.docno.localeCompare(a.docno));
  }

  async receiveBox(input: ReceiveBoxInput): Promise<void> {
    // Writing into the real Priority is switched on on purpose (PRIORITY_WRITE=on), after a test.
    // Until then the box waits and goes by itself once writing is on.
    if (process.env.PRIORITY_WRITE !== "on") throw new PriorityError("WRITE_NOT_OPEN");
    // Sending paused in the settings: the box waits here and goes with the others after.
    if (await isSendingPaused(this.db)) throw new PriorityError("UNAVAILABLE", "PAUSED");
    // Every box is checked in Priority before it is sent, so with reading paused it waits too.
    if (await isPriorityPaused(this.db)) throw new PriorityError("UNAVAILABLE", "PAUSED");
    const credentials = readPriorityCredentials(
      await getPriorityConnection(this.db),
      this.secret(),
    );
    if (!credentials) throw new PriorityError("UNAVAILABLE");
    const http = new OdataHttp(credentials, this.fetchImpl);
    // Only this one box goes to Priority, after asking whether its document has it already.
    await postReceiptLine(http, input);
    // Nothing is read again for it: the box is added to what is shown, and to the document kept.
    const now = Date.now();
    this.takenOut.delete(input.barcode);
    this.sent.set(input.barcode, {
      at: now,
      box: {
        barcode: input.barcode,
        itemNumber: input.itemNumber,
        itemName: "",
        itemNameEn: "",
        warehouseCode: input.warehouseCode,
        weightKg: input.weightKg,
        expiryDate: input.expiryDate,
        enteredDate: new Date(now).toISOString().slice(0, 10),
      },
    });
    const document = this.docs?.cache.docs[input.docno];
    if (document) {
      const lines = Array.isArray(document.TRANSORDER_H_SUBFORM)
        ? (document.TRANSORDER_H_SUBFORM as Row[])
        : [];
      document.TRANSORDER_H_SUBFORM = [
        ...lines,
        {
          PARTNAME: input.itemNumber,
          TQUANT: input.weightKg,
          TOPALLETNAME: input.barcode,
          TOACTNAME: input.barcode.slice(0, LOT_LENGTH),
        },
      ];
    }
  }

  async removeBox(input: RemoveBoxInput): Promise<void> {
    // Without writing switched on no box was ever written, so there is nothing to take out.
    if (process.env.PRIORITY_WRITE !== "on") throw new PriorityError("WRITE_NOT_OPEN");
    // Paused in the settings: the box waits here and goes with the others when the pause ends.
    if (await isPriorityPaused(this.db)) throw new PriorityError("UNAVAILABLE", "PAUSED");
    const credentials = readPriorityCredentials(
      await getPriorityConnection(this.db),
      this.secret(),
    );
    if (!credentials) throw new PriorityError("UNAVAILABLE");
    const http = new OdataHttp(credentials, this.fetchImpl);
    const done = async () => {
      // Hidden from the stock and the documents kept, without reading them again.
      this.sent.delete(input.barcode);
      this.takenOut.set(input.barcode, Date.now());
      // Out of the stock kept too: Priority may not date the box's line anew, so a later reading
      // of only the changes would not take it out.
      const lot = input.barcode.slice(0, LOT_LENGTH);
      const stored =
        this.stock?.cache ?? (await readSetting<StockCache>(this.db, STOCK_KEY))?.value ?? null;
      if (stored) {
        const cache = {
          ...stored,
          rows: stored.rows.filter((row) => text(row.ACTNAME).slice(0, LOT_LENGTH) !== lot),
        };
        if (this.stock) this.stock = { ...this.stock, cache };
        await writeSetting(this.db, STOCK_KEY, cache, null);
      }
      for (const document of Object.values(this.docs?.cache.docs ?? {})) {
        const lines = document.TRANSORDER_H_SUBFORM;
        if (Array.isArray(lines))
          document.TRANSORDER_H_SUBFORM = (lines as Row[]).filter(
            (line) => text(line.TOPALLETNAME) !== input.barcode,
          );
      }
    };
    if (await deleteReceiptLine(http, input)) return done();
    // Not on the document the box was recorded under: it may be on another one.
    const elsewhere = await this.findBoxDocument(input.barcode);
    if (elsewhere && (await deleteReceiptLine(http, { docno: elsewhere, barcode: input.barcode })))
      return done();
    // On no receipt document at all. That is only "nothing to delete" when Priority's stock no
    // longer has the box either; otherwise deleting it here alone would leave it in Priority.
    // Priority is asked fresh for this box's lot alone: the answer decides what is deleted.
    const lot = input.barcode.slice(0, LOT_LENGTH);
    const stock = await this.fetchAll(
      "PARTBAL",
      "ACTNAME,BALANCE",
      `ACTNAME eq '${lot.replace(/'/g, "''")}' and ${STOCK_IN_HAND}`,
    );
    if (stock.some((row) => text(row.ACTNAME).slice(0, LOT_LENGTH) === lot)) {
      console.error(`[priority] box ${input.barcode} is in stock but on no receipt document`);
      throw new PriorityError("UNKNOWN_BOX");
    }
    await done();
  }
}

/**
 * Which documents to ask about again: the open ones, the ones dated in the last few days before
 * the last reading, and the ones that were open last time (to see them closed). As an OData filter.
 */
export function documentsToAsk(stored: DocumentsCache, now: Date, byDate = true): string {
  const since = new Date(Date.parse(stored.syncedAt) - DOCS_OVERLAP_DAYS * 24 * 60 * 60_000);
  const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
  const openBefore = Object.values(stored.docs)
    .filter((row) => OPEN_STATUSES.includes(text(row.ASSCODESTATUS)))
    .map((row) => text(row.DOCNO))
    .filter(Boolean)
    .slice(0, DOCS_OPEN_ASKED);
  void now;
  return [
    ...OPEN_STATUSES.map((status) => `ASSCODESTATUS eq ${quote(status)}`),
    ...(byDate ? [`CURDATE ge ${since.toISOString().slice(0, 10)}T00:00:00Z`] : []),
    ...openBefore.map((docno) => `DOCNO eq ${quote(docno)}`),
  ].join(" or ");
}

/**
 * The stock read from Priority, with what changed from here since that reading: boxes sent are
 * added (until a later reading has them), boxes taken out are left out.
 */
export function withChanges(
  boxes: PriorityStockBox[],
  readAt: number,
  sent: ReadonlyMap<string, { box: PriorityStockBox; at: number }>,
  takenOut: ReadonlyMap<string, number>,
  now: number = Date.now(),
): PriorityStockBox[] {
  const shown = boxes.filter((box) => {
    const at = takenOut.get(box.barcode);
    return at === undefined || at < readAt;
  });
  const have = new Set(shown.map((box) => box.barcode));
  for (const [barcode, { box, at }] of sent) {
    if (have.has(barcode) || at < readAt || now - at > SENT_SHOWN_MS) continue;
    shown.push(box);
  }
  return shown;
}
