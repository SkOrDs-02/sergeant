// Міграція 190 - чистка `finyk_merchant_category_cache` від ключів, що несуть
// імʼя людини з опису переказу (аудит 2026-12-15, M12).
//
// Статичний лейн: форма SQL і синхрон списку маркерів з кодом. Умову
// видалення додатково перевірено тим самим виразом у JS: синтаксис тут
// спільний для Postgres і JavaScript (альтернація, група, якір).

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

import { normalizeMerchantKey } from "@sergeant/finyk-domain/lib";

import { hasTransferParty } from "../../lib/llmRedaction.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "190_finyk_merchant_cache_transfer_keys_cleanup.sql";
const DOWN_FILE = "190_finyk_merchant_cache_transfer_keys_cleanup.down.sql";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("190 - чистка ключів з імʼям людини", () => {
  let up = "";
  let down = "";
  let condition = /$^/;
  beforeAll(async () => {
    up = statementsOnly(
      await fs.readFile(path.join(MIGRATIONS_DIR, UP_FILE), "utf8"),
    );
    down = statementsOnly(
      await fs.readFile(path.join(MIGRATIONS_DIR, DOWN_FILE), "utf8"),
    );
    const source = /merchant_key ~ '([^']+)'/.exec(up)?.[1] ?? "";
    // Джерело читається з файлу міграції в цьому ж репозиторії.
    condition = new RegExp(source, "u");
  });

  it("одна інструкція DELETE по своїй таблиці, схему не чіпає", () => {
    expect(up.trim()).toMatch(
      /^DELETE FROM finyk_merchant_category_cache\s+WHERE merchant_key ~ '[^']+';$/,
    );
    expect(up).not.toMatch(/\b(DROP|ALTER|CREATE|TRUNCATE)\b/i);
  });

  it("down нічого не робить", () => {
    expect(down.trim()).toBe("SELECT 1;");
  });

  it.each([
    "Від: Олена Ш.",
    "Кому: Іван Петренко",
    "Отримувач: Петренко І.",
    "Одержувач: Марія",
    "Відправник: Олег Коваль",
    "Платник: Сидоренко Петро",
    "Переказ від Олега",
    "From: John Smith",
    "To: Anna",
    "Monobank Від: Олена",
  ])("ключ опису %j лягає під видалення", (description) => {
    // Той самий опис хендлер тепер пропускає: список маркерів у SQL мусить
    // покривати все, що впізнає `hasTransferParty`.
    expect(hasTransferParty(description)).toBe(true);
    expect(condition.test(normalizeMerchantKey(description))).toBe(true);
  });

  it.each([
    "ТОВ Вектор Плюс",
    "Сільпо",
    "netflix com",
    "Відділення Нова Пошта",
    "Комунальні послуги",
    "Toyota Центр Київ",
    "Платники податків",
    // Маркер останнім словом: імені після нього немає.
    "Грошовий переказ від",
  ])("ключ опису %j лишається", (description) => {
    expect(condition.test(normalizeMerchantKey(description))).toBe(false);
  });
});
