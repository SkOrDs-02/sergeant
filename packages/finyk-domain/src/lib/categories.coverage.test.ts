/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Розширене покриття каталогу (2026-12-14, рішення власника: «не лише
 * оптика й не лише здоровʼя»). Каталог отримав однозначні MCC із серверної
 * мапи `apps/server/src/lib/mcc/mccMap.ts` і ключові слова поширених
 * українських мерчантів. Кожен рядок нижче колись падав в «Інше».
 *
 * Широкі коди («інша спеціалізована торгівля» 5999, «інші послуги» 7299,
 * 8999, прямий маркетинг 5960-5969) у каталог свідомо НЕ йдуть: сервер
 * штампує `category_slug` з каталогу назавжди, і штамп сильніший за ключові
 * слова. Такі операції лишаються словам і моделі.
 */
import { describe, expect, it } from "vitest";
import { MCC_CATEGORIES, P2P_TRANSFER_MCCS } from "../constants";
import { getCategory } from "./categories";

const byMcc: [string, number, string][] = [
  ["Люксоптика", 8043, "health"],
  ["Офтальмолог", 8042, "health"],
  ["Лікарня", 8062, "health"],
  ["Лабораторія", 8071, "health"],
  ["Ортопедичний салон", 5976, "health"],
  ["METRO Cash&Carry", 5300, "food"],
  ["Кейтеринг", 5811, "restaurant"],
  ["Автомийка", 7542, "transport"],
  ["Паркінг", 7523, "transport"],
  ["СТО", 7538, "transport"],
  ["Укрзалізниця", 4112, "transport"],
  ["App Store", 5817, "subscriptions"],
  ["Одяг", 5691, "shopping"],
  ["Побутова техніка", 5722, "tech"],
  ["Боулінг", 7933, "entertainment"],
  ["Велосипеди", 5940, "sport"],
  ["SPA", 7298, "beauty"],
  ["Школа", 8211, "education"],
  ["Аеропорт", 4582, "travel"],
  ["Турагенція", 4722, "travel"],
  ["Будматеріали", 5039, "home"],
  ["Церква", 8661, "charity"],
];

const byKeyword: [string, string][] = [
  ["LUXOPTICA KYIV", "health"],
  ["Люксоптика", "health"],
  ["Synevo", "health"],
  ["Медичний центр Добробут", "health"],
  ["Психолог", "health"],
  ["VARUS", "food"],
  ["Фуршет", "food"],
  ["Кава Перша", "restaurant"],
  ["Bolt Food", "restaurant"],
  ["Uklon", "transport"],
  ["SOCAR", "transport"],
  ["Шиномонтаж", "transport"],
  ["AliExpress", "shopping"],
  ["Ябко", "tech"],
  ["Karabas.com", "entertainment"],
  ["Зоопарк", "entertainment"],
  ["Sport Life", "sport"],
  ["Watsons", "beauty"],
  ["Prometheus", "education"],
  ["Ryanair", "travel"],
  ["ОСББ Сонячний", "utilities"],
  ["Фонд Притули", "charity"],
];

describe("розширене покриття каталогу: MCC", () => {
  it.each(byMcc)("%s (MCC %i) → %s", (desc, mcc, id) => {
    expect(getCategory(desc, mcc).id).toBe(id);
  });
});

describe("розширене покриття каталогу: ключові слова без MCC", () => {
  it.each(byKeyword)("%s → %s", (desc, id) => {
    expect(getCategory(desc, 0).id).toBe(id);
  });
});

describe("межі розширення", () => {
  it("бренд SaaS перемагає MCC магазину ПЗ", () => {
    expect(getCategory("NOTION LABS", 5734).id).toBe("subscriptions");
    expect(getCategory("FIGMA", 5734).id).toBe("subscriptions");
  });

  it("«кава» не ловить «Кавалер»", () => {
    expect(getCategory("Кавалер", 0).id).toBe("other");
  });

  it("широкі коди лишаються без категорії", () => {
    expect(getCategory("ФОП Іваненко", 5999).id).toBe("other");
    expect(getCategory("ФОП Іваненко", 7299).id).toBe("other");
  });

  it("вужчі категорії й далі перемагають MCC супермаркету", () => {
    expect(getCategory("Зоомагазин", 5411).id).toBe("pets");
  });

  it("кожен MCC належить рівно одній категорії", () => {
    const seen = new Map<number, string>();
    for (const cat of MCC_CATEGORIES) {
      for (const mcc of cat.mccs) {
        expect(seen.get(mcc), `MCC ${mcc}`).toBeUndefined();
        seen.set(mcc, cat.id);
      }
    }
  });

  it("переказ і готівка не потрапляють у каталог", () => {
    const all = new Set(MCC_CATEGORIES.flatMap((c) => c.mccs));
    for (const mcc of [...P2P_TRANSFER_MCCS, 6010, 6011]) {
      expect(all.has(mcc)).toBe(false);
    }
  });
});
