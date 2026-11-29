/**
 * What the weighing system reads from Priority. Everything above this
 * interface is ignorant of whether the data comes from the stand-in
 * (phase 1) or from Priority's own API (phase 6). Phase 4 adds the writes
 * (receiving a box, moving a box); this is the read side the dashboard needs.
 */

export interface PriorityWarehouse {
  /** Priority's warehouse code, for example "Main" or "200". */
  code: string;
  /** Name as defined in Priority, shown exactly as is. */
  name: string;
}

/**
 * One item of the catalog, read only: the LOGPART fields the weighing system uses.
 * Text is shown exactly as Priority has it, whatever language the screen is in.
 */
export interface PriorityItem {
  /** מק״ט, for example "N2015D-S". */
  itemNumber: string;
  name: string;
  nameEn: string;
  /** The item's fixed barcode. */
  barcode: string;
  category: string;
  /** Average carton weight; null when Priority has none. */
  weightKg: number | null;
  shelfLifeDays: number;
  /** Storage text for labels (differs for fresh and frozen). */
  storageText: string;
  packingCode: string;
  origin: string;
  inventoryManaged: boolean;
}

/** One box in stock: a single line of inventory, down to the box barcode. */
export interface PriorityStockBox {
  barcode: string;
  itemNumber: string;
  itemName: string;
  itemNameEn: string;
  warehouseCode: string;
  weightKg: number;
  /** YYYY-MM-DD */
  expiryDate: string;
  /** YYYY-MM-DD */
  enteredDate: string;
}

/** A production order (הזמנת יצור) or the fixed vendor receiving order, read only. */
export interface PriorityOrder {
  docno: string;
  kind: "production" | "vendor";
  /** The item a production order makes; null for the vendor order. */
  itemNumber: string | null;
  /** YYYY-MM-DD */
  date: string;
  status: string;
  /** The storage room of the order's own document in Priority, when it has one. */
  warehouseCode?: string;
}

/** A box received into stock: one line on a receiving document, like TRANSORDER_H_SUBFORM in Priority. */
export interface ReceiveBoxInput {
  /** Whether it was weighed in the factory or bought from a vendor. */
  source: "production" | "vendor";
  /** The order or document the box belongs to. */
  docno: string;
  barcode: string;
  itemNumber: string;
  weightKg: number;
  /** YYYY-MM-DD */
  expiryDate: string;
  warehouseCode: string;
}

export type PriorityErrorCode =
  /** Priority does not answer (down, network, timeout). Safe to retry later. */
  | "UNAVAILABLE"
  /** Priority answered but does not accept the access key or password. */
  | "AUTH_FAILED"
  /** Priority turns requests away (an account locked after failed sign-ins, or too many requests). Not retried by itself. */
  | "RATE_LIMITED"
  /** Priority has no such form (or the address is wrong). */
  | "NOT_FOUND"
  /** Priority refused the request itself (a field or a value it does not know). */
  | "BAD_REQUEST"
  /** This system may not write to Priority yet (write permission is not open). The box waits. */
  | "WRITE_NOT_OPEN"
  /** Priority is paused in the settings: nothing is asked of it or sent to it. The box waits. */
  | "PAUSED"
  /** Sent without reading, and Priority complained: whether it kept the box is asked once reading is back. */
  | "UNVERIFIED"
  /** Tried before, so maybe in Priority already: it waits for reading to be back to be checked first. */
  | "NEEDS_CHECK"
  | "DUPLICATE_BOX"
  | "UNKNOWN_BOX"
  | "UNKNOWN_ITEM"
  | "UNKNOWN_WAREHOUSE"
  | "UNKNOWN_ORDER";

export class PriorityError extends Error {
  constructor(
    public readonly code: PriorityErrorCode,
    /**
     * For UNAVAILABLE: why, when Priority answered but turned the read away (too many reads, a
     * locked account, a wrong key) rather than not answering. The screens treat both alike.
     */
    public readonly reason: PriorityErrorCode | null = null,
    /** Priority's own words, when it answered with a refusal (never the credentials). */
    public readonly words: string | null = null,
  ) {
    super(code);
    this.name = "PriorityError";
  }
}

export interface PriorityClient {
  /** The item catalog, ordered by item number. */
  getItems(): Promise<PriorityItem[]>;
  getWarehouses(): Promise<PriorityWarehouse[]>;
  getStockBoxes(): Promise<PriorityStockBox[]>;
  /** Production orders and the vendor order, newest first. */
  getOrders(): Promise<PriorityOrder[]>;
  /** Adds one box to stock, after checking it is not there already. Throws PriorityError. */
  receiveBox(input: ReceiveBoxInput): Promise<void>;
  /**
   * Takes a box received by mistake out of stock: its line on the receipt document is removed.
   * A box Priority does not have is fine (nothing to remove). Throws PriorityError.
   */
  removeBox(input: RemoveBoxInput): Promise<void>;
  /** The lot numbers (first 16 characters of a box barcode) Priority already has, in stock or on a receipt. */
  getUsedLots(): Promise<string[]>;
  /** The receipt document a box is on (by its full barcode), or null. */
  findBoxDocument(barcode: string): Promise<string | null>;
}

/** The box to take back out of stock, and the document it was received under. */
export interface RemoveBoxInput {
  docno: string;
  barcode: string;
}
