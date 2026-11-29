import { addDays, buildBoxBarcode, itemBarcodeTail } from "../barcodes";
import { formatDate, formatWeight } from "../i18n/format";
import type { PriorityItem } from "@/server/priority/types";
import { buildItemLabelQr, shortItemLabelQr } from "./codes";
import type { LabelValues } from "./model";
import { sampleOrderValues } from "./shipping";

/**
 * What a label looks like with real-looking data, for the designer's preview and
 * the test print. Item fields come from a real item; the label's own data (dates,
 * weight, certificate number) is made up but follows the real formats.
 */
export function sampleValues(item: PriorityItem, today: Date): LabelValues {
  const slaughter = addDays(today, -3);
  const expiry = addDays(slaughter, item.shelfLifeDays);
  const weightKg = 14.02;
  const tail = itemBarcodeTail(item.barcode);

  let boxBarcode = "";
  if (tail) {
    boxBarcode = buildBoxBarcode({
      running: 2,
      itemDigits: tail,
      slaughterDate: slaughter,
      expiryDate: expiry,
      weightKg,
    });
  }
  // An item without a barcode of 7 digits cannot have a box barcode: the preview shows it empty.

  const certificateNo = "123456";
  // A printed label's QR code holds only its print number, so the preview shows one like it.
  let qrItemLabel = "";
  try {
    buildItemLabelQr({
      itemNumber: item.itemNumber,
      certificateNo,
      slaughterDate: slaughter,
      productionDate: today,
      expiryDate: expiry,
    });
    qrItemLabel = shortItemLabelQr(1234567);
  } catch {
    // An item number with a space or "|" cannot go in the QR text.
  }

  return {
    qrItemLabel,
    itemNumber: item.itemNumber,
    name: item.name,
    nameEn: item.nameEn,
    itemBarcode: item.barcode,
    category: item.category,
    weightAvg: item.weightKg === null ? "" : formatWeight(item.weightKg),
    shelfLife: String(item.shelfLifeDays),
    storageText: item.storageText,
    packingCode: item.packingCode,
    origin: item.origin,
    slaughterDate: formatDate(slaughter),
    productionDate: formatDate(today),
    expiryDate: formatDate(expiry),
    weightKg: formatWeight(weightKg),
    certificateNo,
    runningNumber: "0002",
    boxBarcode,
    // A made-up pallet, so a pallet layout previews with real-looking data.
    palletNumber: "12",
    palletBoxes: "24",
    palletWeight: formatWeight(336.5),
    palletDate: formatDate(today),
    palletContents: `${item.name} × 24`,
    qrPallet: "NFP1|12",
    ...sampleOrderValues(today),
  };
}
