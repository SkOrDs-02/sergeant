/**
 * Точковий запит картки zakaz.ua за одним невідомим штрихкодом.
 *
 * AI-CONTEXT (рішення власника 2026-12-14): масову викачку каталогу
 * zakaz.ua відкинуто, бо її прямо забороняють їхні robots.txt і умови
 * користування. Точковий запит власник прийняв свідомо, знаючи, що
 * `stores-api.zakaz.ua/robots.txt` теж закриває API. Тому межі тут жорсткі
 * і всі вони частина рішення, а не оптимізація:
 *
 * - запит іде лише на скан коду, якого немає ні в `product_catalog`, ні в
 *   OFF; результат лягає в каталог, тож той самий код удруге не питається;
 * - глобальний бюджет `zakaz` (60 на годину на всі інстанси);
 * - магазини з `ZAKAZ_STORE_IDS` по черзі до першого збігу, дефолт один;
 * - без обходу будь-якого захисту: звичайний GET із чесним User-Agent;
 * - лише факти етикетки (назва, марка, КБЖВ), без фото, опису й цін;
 * - вимикач `ZAKAZ_LOOKUP_ENABLED`, дефолт `false`.
 *
 * Джерело бонусне, як Сільпо: функція ніколи не кидає. Збій чи вичерпаний
 * бюджет дають `null`, і каскад іде далі так, ніби джерела немає.
 */
import { env } from "../../env.js";
import { recordExternalHttp } from "../../lib/externalHttp.js";
import { elapsedMs } from "../../lib/timing.js";
import { logger } from "../../obs/logger.js";
import { barcodeLookupsTotal } from "../../obs/metrics.js";
import {
  normalizeZakazBarcode,
  type NormalizedZakazBarcode,
  type ZakazProductResponse,
} from "../../lib/normalizers/index.js";
import { tryConsumeUpstreamBudget } from "./upstreamBudget.js";

const ZAKAZ_BASE = "https://stores-api.zakaz.ua/stores";
const USER_AGENT = "Sergeant-NutritionApp/1.0 (https://sergeant.com.ua)";
const TIMEOUT_MS = 4000;

function record(outcome: string, ms: number): void {
  try {
    barcodeLookupsTotal.inc({ source: "zakaz", outcome });
  } catch {
    /* ignore */
  }
  recordExternalHttp("zakaz", outcome, ms);
}

/** stores-api приймає лише GTIN-14 з провідними нулями. */
export function toGtin14(barcode: string): string | null {
  const digits = barcode.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 14) return null;
  return digits.padStart(14, "0");
}

export function parseStoreIds(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d{1,20}$/.test(s));
}

async function lookupInStore(
  storeId: string,
  gtin: string,
): Promise<NormalizedZakazBarcode | null> {
  const url = `${ZAKAZ_BASE}/${storeId}/products/${gtin}/`;
  const start = process.hrtime.bigint();
  const r = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "uk" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) {
    record(
      r.status === 429 ? "rate_limited" : r.status >= 500 ? "error" : "miss",
      elapsedMs(start),
    );
    return null;
  }
  const product = normalizeZakazBarcode(
    (await r.json()) as ZakazProductResponse,
  );
  record(product ? "hit" : "miss", elapsedMs(start));
  return product;
}

export async function lookupZakazBarcode(
  barcode: string,
): Promise<NormalizedZakazBarcode | null> {
  if (!env.ZAKAZ_LOOKUP_ENABLED) return null;
  // Внутрішньомагазинні вагові коди (префікс 2) у zakaz не шукаємо: у
  // кожної мережі вони свої, і збіг означав би чужий товар.
  if (barcode.startsWith("2")) return null;
  const gtin = toGtin14(barcode);
  if (!gtin) return null;

  for (const storeId of parseStoreIds(env.ZAKAZ_STORE_IDS)) {
    try {
      if (!(await tryConsumeUpstreamBudget("zakaz", { keyed: false }))) {
        return null;
      }
      const product = await lookupInStore(storeId, gtin);
      if (product) return product;
    } catch (e) {
      record("error", 0);
      logger.warn(
        { err: e instanceof Error ? e.message : String(e), storeId },
        "zakaz lookup failed",
      );
      return null;
    }
  }
  return null;
}
