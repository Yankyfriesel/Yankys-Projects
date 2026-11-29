import { OdataError, type OdataHttp } from "./odata";
import { PriorityError, type ReceiveBoxInput } from "./types";

const DOCNO = /^[A-Za-z0-9._-]{1,40}$/;
const BARCODE = /^[A-Za-z0-9._-]{1,60}$/;

/** The line of one box, the way the current program writes it. */
function lineOf(input: ReceiveBoxInput) {
  return {
    PARTNAME: input.itemNumber,
    // The weight is the quantity put into the box. The composed quantity stays zero, otherwise
    // Priority asks for component issues. The taken-in quantity is left out: Priority fills it
    // itself, and naming it makes Priority look for a lot that already exists.
    TQUANT: input.weightKg,
    PQUANT: 0,
    PTQUANT: 0,
    // Only the box (pallet) name: Priority creates the lot itself. Naming the lot too makes it
    // look for one that already exists.
    TOPALLETNAME: input.barcode,
    TOPP_EXPIRYDATE: `${input.expiryDate}T00:00:00Z`,
  };
}

const linesOf = (docno: string) => `DOCUMENTS_H(DOCNO='${docno}',TYPE='H')/TRANSORDER_H_SUBFORM`;

/** The line numbers (KLINE) the document holds for this box. */
async function linesFor(http: OdataHttp, docno: string, barcode: string): Promise<number[]> {
  const found = await http.get<{ value?: { KLINE?: unknown }[] }>(linesOf(docno), {
    $select: "KLINE",
    $filter: `TOPALLETNAME eq '${barcode}'`,
  });
  return (found.value ?? []).map((row) => Number(row.KLINE)).filter(Number.isInteger);
}

/** True when the document already holds a line for this box. */
async function lineExists(http: OdataHttp, docno: string, barcode: string): Promise<boolean> {
  return (await linesFor(http, docno, barcode)).length > 0;
}

/**
 * Takes a box back out of stock: the box's line on the receipt document is deleted. Priority's
 * answer alone is not trusted here either: Priority may complain and still delete the line, or
 * still list it for a moment after deleting it. So the document is asked again, a few times over
 * a few seconds, and only a line that is still there in the end counts as kept.
 * Returns false when the document holds no line for the box (nothing was deleted: the caller
 * must look elsewhere), true when its line was deleted.
 * Throws PriorityError: UNAVAILABLE (try again), WRITE_NOT_OPEN, or BAD_REQUEST when Priority
 * keeps the line (for example a document that is already final).
 */
export async function deleteReceiptLine(
  http: OdataHttp,
  input: { docno: string; barcode: string },
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<boolean> {
  if (!DOCNO.test(input.docno)) throw new PriorityError("UNKNOWN_ORDER");
  if (!BARCODE.test(input.barcode)) throw new PriorityError("BAD_REQUEST");
  try {
    let complaint: OdataError | null = null;
    const klines = await linesFor(http, input.docno, input.barcode);
    if (klines.length === 0) return false;
    for (const kline of klines) {
      try {
        await http.delete(`${linesOf(input.docno)}(KLINE=${kline})`);
      } catch (error) {
        // Priority answered with a complaint: whether the line went is asked below.
        if (!(error instanceof OdataError) || error.status === null || error.status === 403)
          throw error;
        complaint = error;
      }
    }
    for (const wait of [0, 500, 1000, 1500]) {
      if (wait) await pause(wait);
      if (!(await lineExists(http, input.docno, input.barcode))) return true;
    }
    if (complaint) throw complaint;
    throw new PriorityError("BAD_REQUEST");
  } catch (error) {
    if (!(error instanceof OdataError)) throw error;
    if (error.status === 403) throw new PriorityError("WRITE_NOT_OPEN");
    console.error("[priority] a box line could not be deleted:", error.code, error.detail);
    if (["UNAVAILABLE", "AUTH_FAILED", "RATE_LIMITED"].includes(error.code))
      throw new PriorityError(error.code);
    throw new PriorityError("BAD_REQUEST");
  }
}

/**
 * Adds one box as a line to a receipt document in Priority, the way the current program does:
 * the box barcode (as the pallet), the item, the weight and the expiry date, under the document's
 * number. Priority creates the lot itself, and answers with a complaint about the "composed
 * quantity" even though it saved the line, so the answer alone is not trusted: the document is
 * asked whether the line is there. A box already in the document is never added twice.
 * Throws PriorityError; the words Priority gave are in OdataError.detail.
 */
export async function postReceiptLine(http: OdataHttp, input: ReceiveBoxInput): Promise<void> {
  if (!DOCNO.test(input.docno)) throw new PriorityError("UNKNOWN_ORDER");
  if (!BARCODE.test(input.barcode)) throw new PriorityError("BAD_REQUEST");
  // Always asked first, so a box already in the document is never sent again. When Priority
  // cannot be read, the box waits: it is never sent without this check.
  if (await lineExists(http, input.docno, input.barcode)) return;
  try {
    await http.post(linesOf(input.docno), lineOf(input));
  } catch (error) {
    if (!(error instanceof OdataError)) throw error;
    // No permission to write: the box waits instead of failing.
    if (error.status === 403) throw new PriorityError("WRITE_NOT_OPEN");
    const words = error.detail;
    if (/מק.?ט|PARTNAME/.test(words)) throw new PriorityError("UNKNOWN_ITEM");
    if (/כבר קיים|already exists|duplicate/i.test(words)) throw new PriorityError("DUPLICATE_BOX");
    // Priority complained but kept the line: that is a box received.
    if (error.status !== null && (await lineExists(http, input.docno, input.barcode))) return;
    throw error;
  }
}
