/**
 * Last validated: 2026-07-25
 * Status: Active
 *
 * AI-CONTEXT: попередня версія цієї перевірки жила в
 * `assistantCatalogue.test.ts` і звіряла каталог із **рукописною копією**
 * набору, оголошеною в тому ж тестовому файлі. Вона була зелена, поки в
 * продукті співіснували чотири різні набори — бо копія в тесті збігалась
 * сама з собою. Тут порівнюються реальні множини, і жодного літерального
 * списку id у файлі немає навмисно: список, оголошений у тесті, старіє
 * рівно так само, як старів попередній.
 */
import { describe, expect, it } from "vitest";

import {
  ASSISTANT_CAPABILITIES,
  getCapabilityServerTool,
} from "./assistantCatalogue";
import {
  RISKY_TOOL_IDS,
  TOOL_RISK,
  capabilityAsksConfirmation,
  isRiskyTool,
  requiresConfirmation,
  requiresConfirmationOnFileTurn,
} from "./toolRisk";
import { TOOL_OUTCOME_CLASS } from "../hubchat/toolOutcomeClass";

const capabilityIds = new Set(ASSISTANT_CAPABILITIES.map((c) => c.id));
const catalogueRisky = new Set(
  ASSISTANT_CAPABILITIES.filter((c) => c.risky).map((c) => c.id),
);

describe("TOOL_RISK ↔ каталог здібностей", () => {
  it("жоден ризиковий id не є привидом — усі існують у каталозі", () => {
    // Робить неможливим стан, у якому набір містить інструмент, якого в
    // продукті немає. Саме так у web-копії роками жив `delete_workout`:
    // ані серверного tool-def, ані клієнтського хендлера, ані запису в
    // каталозі — але UI цілком серйозно вважав його ризиковим.
    const ghosts = [...RISKY_TOOL_IDS].filter((id) => !capabilityIds.has(id));
    expect(ghosts).toEqual([]);
  });

  it("множини збігаються в ОБИДВА боки", () => {
    // Порівнюємо множини, а не кількості: збіг довжин нічого не доводить.
    expect(new Set(catalogueRisky)).toEqual(new Set(RISKY_TOOL_IDS));
  });

  it("кожен ризиковий інструмент має явний режим, без дефолту", () => {
    // `TOOL_RISK[x] ?? "reversible"` було б найзручнішою і найгіршою
    // помилкою: новий деструктивний інструмент тихо отримав би
    // наймʼякший режим і виконувався б без підтвердження.
    for (const id of RISKY_TOOL_IDS) {
      expect(["destructive", "reversible"]).toContain(TOOL_RISK[id]);
    }
  });

  it("підтвердження вимагають саме незворотні дії", () => {
    // Рішення founder-а #8: «Тільки незворотне (видалення, перезапис)».
    // Асерт фіксує межу поіменно — зсув в будь-який бік має бути свідомим
    // рішенням, а не побічним ефектом рефакторингу.
    const confirming = [...RISKY_TOOL_IDS].filter(requiresConfirmation).sort();
    expect(confirming).toEqual([
      // 2026-12-14 (рішення власника): запис у зовнішній кошик Сільпо без undo.
      "add_to_silpo_cart",
      "batch_categorize",
      // Стирає всі позиції активної комори одним викликом, без undo.
      "clear_pantry",
      // B21/B22 (рішення власника 2026-09-29): канали ін'єкції з чужого тексту.
      "create_transaction",
      // Видаляє звичку разом з усією історією; undo є, але підтвердження до дії.
      "delete_habit",
      "delete_transaction",
      "export_module_data",
      "forget",
      "remember",
      // Аудит безпеки 2026-12: пуш із довільним текстом у майбутньому.
      "set_one_time_reminder",
      // 2026-12-04: «скасуй останнє». Гейт знімає лише веб і лише на пряме
      // прохання людини в першому ході (`hub/chat/undoRequest.ts`).
      "undo_last_action",
    ]);
  });

  it("оборотні дії НЕ вимагають підтвердження", () => {
    // Друга половина рішення #8: «Решта — одразу, з кнопкою скасувати».
    // Без цього асерта найпростіший спосіб «полагодити» падіння —
    // позначити все як destructive, і діалог почне зʼявлятись на кожну дію.
    expect(requiresConfirmation("hide_transaction")).toBe(false);
    expect(requiresConfirmation("archive_habit")).toBe(false);
  });

  it("B39: overwrite-інструменти Фініка класифіковано reversible, не destructive", () => {
    // `set_budget_limit`, `set_monthly_plan`, `update_budget`,
    // `change_category` перезаписують значення без явної згоди людини —
    // до фіксу B39 вони взагалі не мали запису в `TOOL_RISK`, тобто ні
    // блокуючого підтвердження, ні undo. Founder уточнив межу: вони
    // reversible (мають робочий `undo`), а не destructive — модал НЕ
    // повинен їх блокувати.
    for (const id of [
      "set_budget_limit",
      "set_monthly_plan",
      "update_budget",
      "change_category",
    ]) {
      expect(TOOL_RISK[id]).toBe("reversible");
      expect(requiresConfirmation(id)).toBe(false);
      expect(isRiskyTool(id)).toBe(true);
    }
  });

  it("B21: remember / create_transaction / export_module_data / set_one_time_reminder вимагають підтвердження", () => {
    for (const id of [
      "remember",
      "create_transaction",
      "export_module_data",
      "set_one_time_reminder",
    ]) {
      expect(requiresConfirmation(id), id).toBe(true);
      expect(isRiskyTool(id), id).toBe(true);
    }
  });

  it("нериковий інструмент із каталогу не проходить жоден із гейтів", () => {
    expect(isRiskyTool("log_weight")).toBe(false);
    expect(requiresConfirmation("log_weight")).toBe(false);
    // Кожен серверний тул каталогу без запису в TOOL_RISK — без діалогу.
    for (const c of ASSISTANT_CAPABILITIES) {
      const tool = getCapabilityServerTool(c);
      if (tool === null || tool in TOOL_RISK) continue;
      expect(requiresConfirmation(tool), tool).toBe(false);
    }
  });

  it("інструмент поза каталогом вимагає підтвердження — гейт зачиняється, а не відчиняється", () => {
    // Аудит 2026-09-15 § 1: раніше `false`, тобто новий деструктивний тул без
    // реєстрації в TOOL_RISK виконувався мовчки. Тепер — зайве питання людині.
    expect(requiresConfirmation("невідомий_інструмент")).toBe(true);
    expect(isRiskyTool("невідомий_інструмент")).toBe(false);
  });

  it("risky-можливість, яка шлеться ОДРАЗУ, справді впирається в підтвердження", () => {
    // Картка можливості (`CapabilityDetailModal`) саме в цій гілці —
    // `requiresInput: false` плюс `risky` — обіцяє людині: «перед самою
    // зміною чат ще раз перепитає». Обіцянка тримається на ДВОХ окремих
    // реєстрах: прапорці `risky` в каталозі і класифікації `TOOL_RISK`.
    // Вони можуть розійтись, і нова risky-можливість без вводу, чий тул
    // забули класифікувати деструктивним, зробила б підказку брехнею
    // (аудит шуму 2026-09-16, WF-22).
    //
    // Умова НАВМИСНО вужча за «будь-яка risky»: ширший інваріант не
    // тримається і не мусить. `change_category` має `risky: true`, але
    // `requiresInput: true` — заготовка лягає в поле, людина шле її сама,
    // і картка їй жодного підтвердження не обіцяє. Там роль `risky` —
    // попереджувальний блок у картці, не гейт.
    const riskyAutoSend = ASSISTANT_CAPABILITIES.filter(
      (c) => c.risky && !c.requiresInput,
    );
    expect(riskyAutoSend.length).toBeGreaterThan(0);
    for (const c of riskyAutoSend) {
      const tool = getCapabilityServerTool(c);
      expect(
        tool,
        `${c.id}: risky-можливість без серверного тула`,
      ).not.toBeNull();
      expect(requiresConfirmation(tool!), c.id).toBe(true);
    }
  });
});

describe("capabilityAsksConfirmation", () => {
  it("бейдж підтвердження лише там, де гейт справді перепитує", () => {
    for (const c of ASSISTANT_CAPABILITIES) {
      const tool = getCapabilityServerTool(c);
      const expected =
        tool !== null &&
        tool !== "undo_last_action" &&
        requiresConfirmation(tool);
      expect(capabilityAsksConfirmation(c), c.id).toBe(expected);
    }
  });

  it("відкат із каталогу не обіцяє перепитування: запуск і є проханням скасувати", () => {
    const undo = ASSISTANT_CAPABILITIES.find(
      (c) => c.id === "undo_last_action",
    );
    expect(undo).toBeDefined();
    expect(capabilityAsksConfirmation(undo!)).toBe(false);
  });

  it("скасовні дії (reversible) не позначені як такі, що перепитують", () => {
    const reversible = ASSISTANT_CAPABILITIES.filter(
      (c) => TOOL_RISK[getCapabilityServerTool(c) ?? ""] === "reversible",
    );
    expect(reversible.length).toBeGreaterThan(0);
    for (const c of reversible) {
      expect(capabilityAsksConfirmation(c), c.id).toBe(false);
    }
  });
});

describe("requiresConfirmationOnFileTurn", () => {
  const entries = Object.entries(TOOL_OUTCOME_CLASS);

  it("кожен інструмент, що змінює дані, на ході з файлом питає згоди", () => {
    const mutating = entries.filter(([, c]) => c === "state-mutating");
    expect(mutating.length).toBeGreaterThan(0);
    for (const [name] of mutating) {
      expect(requiresConfirmationOnFileTurn(name), name).toBe(true);
    }
  });

  it("читальні інструменти без незворотного ризику йдуть без діалогу", () => {
    const reads = entries.filter(
      ([name, c]) => c === "advice" && !requiresConfirmation(name),
    );
    expect(reads.length).toBeGreaterThan(0);
    for (const [name] of reads) {
      expect(requiresConfirmationOnFileTurn(name), name).toBe(false);
    }
  });

  it("незворотне і невідоме питає згоди й тут", () => {
    for (const name of Object.keys(TOOL_RISK)) {
      if (requiresConfirmation(name)) {
        expect(requiresConfirmationOnFileTurn(name), name).toBe(true);
      }
    }
    expect(requiresConfirmationOnFileTurn("no_such_tool")).toBe(true);
    expect(requiresConfirmationOnFileTurn("constructor")).toBe(true);
  });
});
