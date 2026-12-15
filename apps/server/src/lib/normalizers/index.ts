export {
  normalizeOFFBarcode,
  normalizeOFFSearch,
  type OFFProduct,
  type OFFSearchProduct,
  type NormalizedOFFBarcode,
  type NormalizedOFFSearch,
} from "./off.js";

export {
  normalizeUSDABarcode,
  normalizeUSDASearch,
  FDC_NUTRIENT,
  type USDAFood,
  type USDAFoodNutrient,
  type USDASearchFood,
  type NormalizedUSDABarcode,
  type NormalizedUSDASearch,
} from "./usda.js";

export {
  toNumberOrNull,
  normalizeMonoAccount,
  normalizeMonoJar,
  normalizeMonoTransaction,
  type MonoAccountRow,
  type MonoJarRow,
  type MonoTransactionRow,
  type NormalizedMonoAccount,
  type NormalizedMonoJar,
  type NormalizedMonoTransaction,
} from "./mono.js";

export {
  normalizeUPCitemdb,
  type UPCitemdbItem,
  type UPCitemdbResponse,
  type NormalizedUPCitemdbBarcode,
} from "./upcitemdb.js";

export { UK_TO_EN, translateFirstToken } from "./uk-to-en.js";

export {
  normalizeSilpoReceiptItem,
  normalizeSilpoReceiptSummary,
  normalizeSilpoReceiptDetail,
  type SilpoReceiptItemRow,
  type SilpoReceiptRow,
  type NormalizedSilpoReceiptItem,
  type NormalizedSilpoReceiptSummary,
  type NormalizedSilpoReceiptDetail,
} from "./silpo.js";

export {
  normalizeZakazBarcode,
  parseZakazEnergyKcal,
  parseZakazGrams,
  type ZakazProduct,
  type ZakazProductResponse,
  type NormalizedZakazBarcode,
} from "./zakaz.js";
