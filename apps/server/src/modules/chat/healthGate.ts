/**
 * Status: Active
 *
 * Гейт «дані про здоровʼя → модель» для `/api/chat` (GDPR Art. 9(2)(a)).
 * Джерело правди — збережена `healthDataConsent` (`lib/healthConsent.ts`);
 * клієнтський прапорець ніколи не вирішує, це лише UX.
 *
 * Дані до моделі йдуть трьома шляхами, і кожен закритий окремо:
 *   1. КОНТЕКСТ — клієнтський знімок (`stripHealthContext`) плюс серверні
 *      добавки першого туру (RAG у `ai-memory/service.ts`, кореляції у
 *      `coach.ts`);
 *   2. TOOLS — health-only tools не в payload (`tools.ts::filterToolsByHealthConsent`);
 *   3. TOOL_RESULTS — round-trip: те, що клієнт виконав, до моделі
 *      не доходить (`redactHealthToolResults`), а `tool_use`-вхід у відтвореній
 *      історії обнуляється (`redactHealthToolCalls`).
 *
 * AI-DANGER: клієнтський `context` — плоский рядок, тож `stripHealthContext`
 * тримається на префіксах секцій, які пише `apps/web/src/core/lib/
 * hubChatContext/sections.ts`. Зміниш назву секції там — онови регекси тут
 * (тест `healthGate.test.ts` фіксує поточні рядки). Те, що людина сама
 * НАБРАЛА в повідомленні (`messages`), не фільтрується: вирізати «я сьогодні
 * важив 80 кг» із вільного тексту без класифікатора неможливо, і
 * `privacyDocument.ts` каже це прямо.
 */

import {
  HEALTH_CONSENT_REQUIRED_MESSAGE,
  TURN_REFS_HEADING,
  habitCorrelationMetric,
  isGoalProfileLabel,
  isHealthMemoryEntry,
  isHealthMemoryCategory,
  isHealthProfileLabel,
  isHubChatToolName,
  isWeightGoalFact,
} from "@sergeant/shared";
import { HEALTH_ONLY_TOOL_NAMES, NON_HEALTH_REF_TOOL_NAMES } from "./tools.js";
import type { CoachMemory, CoachSnapshot } from "./coach.js";

/**
 * Текст-замінник `tool_result` (і те, що модель має донести людині). Це
 * САМЕ копія з `@sergeant/shared`, а не власна: сервер і web показують одне.
 */
export const HEALTH_CONSENT_TOOL_NOTICE = HEALTH_CONSENT_REQUIRED_MESSAGE;

/**
 * Заміна результату `remember` health-категорії без згоди. Клієнт цей факт уже
 * записав у памʼять на пристрої, тож загальний текст «потрібна згода»
 * збивав модель: вона вважала запис невдалим і викликала `remember` ще раз,
 * а хід лишався без тексту (FULL-20261126-AI-2). Тут і правда (збережено), і
 * наказ не повторювати; сам факт у результат не повертаємо.
 */
export const HEALTH_CONSENT_REMEMBER_SAVED_NOTICE =
  "Факт збережено в профілі на пристрої. Без згоди на дані про здоровʼя я не користуюся такими фактами в порадах: її вмикають в Налаштування → Дані та приватність. Скажи це людині одним-двома реченнями. Не викликай інструменти повторно.";

/** Результат `remember`, який клієнт виконав успішно (`memoryHandlers.ts`). */
const REMEMBER_SAVED_RESULT = /^(?:Запамʼятав|Оновив): /;

/**
 * Інструкція моделі, коли згоди немає (`buildSystem`, після cached-префікса).
 * Наш власний текст, тож без `<user_data>`-огорожі.
 */
export const HEALTH_CONSENT_SYSTEM_NOTE = [
  "ЗГОДА НА ДАНІ ПРО ЗДОРОВʼЯ: користувач її НЕ надав.",
  "Тренування, вага, заміри, самопочуття, харчування, калорії й фото страв тобі недоступні: їх немає в контексті навмисно, а відповідні інструменти вимкнено.",
  "Якщо користувач питає про це або просить щось записати, не вгадуй і не вигадуй дані. Скажи одним-двома реченнями, на «ти»: для цього потрібна згода на дані про здоровʼя, і вмикається вона в Налаштування → Дані та приватність.",
  "Фінанси, звички й решту роби як завжди.",
].join("\n");

const HEALTH_SECTION_TAG =
  /^\[(?:Тренування|Фізрук[^\]]*|Останнє тренування вправи|Харчування[^\]]*)\]/;
const HEALTH_MODULE_SUFFIX = /\(модуль:\s*(?:fizruk|nutrition)\)\s*$/;
const INSIGHTS_HEADING = /^\[Аналітичні інсайти\]/;
// Категорії профілю з даними про здоровʼя (`@sergeant/shared/healthMemory`:
// health, allergy, diet, training + цілі з вагою). Мітки порівнюємо з
// переліком із shared, а не регексом на одну «Здоровʼя» (аудит `priv-06`).
// Рядок профілю в контексті: `  <Мітка>: факт; факт` (`sections.ts`).
const PROFILE_CONTEXT_LINE = /^(\s+)([^:\n]+):\s?(.*)$/;
// Запис у `my_profile`: `  - [<Мітка>] факт (id:…)` (`memoryHandlers.ts`).
const PROFILE_ENTRY_LINE = /\[([^\]\n]+)\]\s*(.*)$/;

/**
 * Рядок профілю в клієнтському контексті → що з ним робити без згоди:
 * `null` = лишити, `""` = прибрати, інакше — лишити тільки цей залишок
 * (старі клієнти шлють усі цілі одним рядком «Цілі: …»).
 */
function stripProfileContextLine(line: string): string | null {
  const m = PROFILE_CONTEXT_LINE.exec(line);
  if (!m) return null;
  const [, indent = "", label = "", facts = ""] = m;
  if (isHealthProfileLabel(label)) return "";
  if (isGoalProfileLabel(label)) {
    const kept = facts
      .split("; ")
      .filter((f) => f.trim() !== "" && !isWeightGoalFact(f));
    if (kept.length === facts.split("; ").length) return null;
    return kept.length === 0
      ? ""
      : `${indent}${label.trim()}: ${kept.join("; ")}`;
  }
  return null;
}

function isHealthProfileEntryLine(line: string): boolean {
  const m = PROFILE_ENTRY_LINE.exec(line);
  if (!m) return false;
  const [, label = "", rest = ""] = m;
  return (
    isHealthProfileLabel(label) ||
    (isGoalProfileLabel(label) && isWeightGoalFact(rest))
  );
}

// Рядок блоку записів: `- <tool>: <результат>` (`turnRefs.ts` веба). Будь-яка
// інша форма всередині блоку вирізається.
const TURN_REF_LINE = /^- ([a-z][a-z0-9_]*): /;
// Та сама форма з поблажливим розпізнаванням (відступ, пробіли): так ловимо
// рядок запису і поза блоком, якщо заголовок зламано.
const LOOSE_TURN_REF_LINE = /^\s*-\s*([a-z][a-z0-9_]*)\s*:/;

// Tools, чий вердикт `classifyToolUse` залежить від входу; у блоці записів
// входу немає, тож без згоди їхній результат вирізається цілком. Список іде в
// парі зі `switch` у `classifyToolUse`: гейт у `healthGate.test.ts` вимагає,
// щоб кожне імʼя реєстру мало рівно один вердикт.
export const INPUT_DEPENDENT_HEALTH_TOOL_NAMES: ReadonlySet<string> = new Set([
  "get_daily_series",
  "habit_correlation",
  "compare_weeks",
  "export_module_data",
  "remember",
  "my_profile",
  "morning_briefing",
  "weekly_summary",
  // Вердикт залежить від результату: підсумок відкатаної дії може бути
  // підходом Фізрука чи прийомом їжі зі значеннями.
  "undo_last_action",
]);

/**
 * Чи лишити рядок блоку `[Записи з попередньої відповіді]` без згоди.
 *
 * AI-DANGER: перевірка дозвільна, а не заборонна. Лишається лише рядок рівно
 * у форматі вебу з інструментом Фініка, Рутини чи комори
 * (`NON_HEALTH_REF_TOOL_NAMES`); записи Фізрука, Харчування й памʼяті,
 * невідоме імʼя, рядок без префікса чи з відступом вирізаються. Блок триває
 * до кінця контексту (веб дописує його останнім), тож рядок «після блоку» не
 * може вислизнути з нього, підробивши кінець.
 */
function keepTurnRefLine(line: string): boolean {
  const name = TURN_REF_LINE.exec(line)?.[1];
  return (
    name !== undefined &&
    NON_HEALTH_REF_TOOL_NAMES.has(name) &&
    !INPUT_DEPENDENT_HEALTH_TOOL_NAMES.has(name)
  );
}

/**
 * Контекст, який іде моделі: зі згодою на дані про здоровʼя — як є, без
 * неї — після `stripHealthContext`.
 */
export function gateClientContext(context: string, consent: boolean): string {
  return consent ? context : stripHealthContext(context);
}

/**
 * Прибирає з клієнтського знімка секції про здоровʼя: тренування, харчування,
 * рекомендації модулів fizruk/nutrition, health-категорії профілю (здоровʼя,
 * алергії, дієта, тренування, цілі про вагу), всю секцію інсайтів (вона
 * крос-модульна: день тренувань, калорії проти звичок) і з блоку записів
 * попередньої відповіді — рядки поза Фініком, Рутиною й коморою.
 */
export function stripHealthContext(context: string): string {
  if (!context) return context;
  const out: string[] = [];
  let inInsights = false;
  let inTurnRefs = false;
  for (const line of context.split("\n")) {
    if (line.trimStart().startsWith(TURN_REFS_HEADING)) {
      inTurnRefs = true;
      out.push(TURN_REFS_HEADING);
      continue;
    }
    if (inTurnRefs) {
      if (keepTurnRefLine(line)) out.push(line);
      continue;
    }
    // Рядок запису інструмента поза блоком (зламаний заголовок): той самий
    // дозвільний фільтр, щоб зламаний блок не обходив вирізання.
    const looseName = LOOSE_TURN_REF_LINE.exec(line)?.[1];
    if (
      looseName !== undefined &&
      isHubChatToolName(looseName) &&
      !keepTurnRefLine(line)
    ) {
      continue;
    }
    if (INSIGHTS_HEADING.test(line)) {
      inInsights = true;
      continue;
    }
    if (inInsights) {
      // Елементи секції — відступні рядки; перший не-відступний завершує її.
      if (/^\s/.test(line)) continue;
      inInsights = false;
    }
    if (HEALTH_SECTION_TAG.test(line)) continue;
    if (HEALTH_MODULE_SUFFIX.test(line)) continue;
    const profileLine = stripProfileContextLine(line);
    if (profileLine === "") continue;
    out.push(profileLine ?? line);
  }
  return out.join("\n");
}

const HEALTH_DAILY_METRICS = new Set([
  "kcal",
  "protein",
  "water",
  "workout_volume",
  "workouts",
  "weight",
  "wellbeing",
  "sleep",
  "energy",
  "last_meal_eve",
]);

// Рядки `morning_briefing` / `weekly_summary`
// (`chatActions/crossActions/briefingHandlers.ts`), що несуть health.
// `\b` тут не годиться: у JS він не бачить кирилицю як «слово».
const BRIEFING_HEALTH_LINE =
  /^(?:Заплановано тренувань|Калорії|Тренувань|Обʼєм)(?::|\s|$)/;

type ToolVerdict = "block" | "filter-lines" | "pass";

/**
 * Інструменти поза групами модулів (крос-модульні, утиліти, памʼять), які
 * даних про здоровʼя не повертають. Кожен запис несе причину.
 *
 * AI-DANGER: до 2026-12-14 `classifyToolUse` закінчувався `default: "pass"`,
 * тож новий крос-модульний інструмент із вагою чи калоріями йшов у модель
 * без згоди, і жоден тест цього не бачив. Тепер невідоме імʼя блокується, а
 * `healthGate.test.ts` вимагає, щоб кожне імʼя реєстру мало явний вердикт:
 * health-only, модульний не-health, залежний від входу або запис тут. Не
 * додавай сюди інструмент, щоб тест позеленів: спершу переконайся, що його
 * вихід справді не несе даних Фізрука чи Харчування.
 */
export const HEALTH_NEUTRAL_TOOL_NAMES: Readonly<Record<string, string>> = {
  spending_trend: "фінанси",
  category_breakdown: "фінанси",
  detect_anomalies: "аномалії витрат, лише фінанси",
  habit_trend: "звички Рутини",
  calculate_1rm: "калькулятор над числами з входу, збережених даних не читає",
  convert_units: "калькулятор одиниць",
  save_note: "повертає лише підтвердження запису нотатки",
  delete_note: "повертає лише підтвердження видалення",
  list_notes:
    "довільний текст нотаток людини, не дані модулів; фільтр тексту окремим рішенням",
  notification_settings: "налаштування сповіщень",
  set_one_time_reminder: "текст нагадування від людини",
  one_time_reminders: "список нагадувань людини",
  forget: "видаляє запис памʼяті за id, повертає підтвердження",
  recall_memory:
    "health-рядки ai_memories фільтрує сервіс памʼяті без згоди (ai-memory/healthRows.ts)",
  more_tools: "мета-інструмент звуженого реєстру, повертає назви інструментів",
};

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

/**
 * Що робити з викликом за його імʼям і входом. Змішані крос-модульні tools
 * розбираємо за параметрами: `get_daily_series` без health-метрик — це
 * фінанси/звички, і чат без згоди має їх зберегти.
 */
function classifyToolUse(name: string, rawInput: unknown): ToolVerdict {
  if (HEALTH_ONLY_TOOL_NAMES.has(name)) return "block";
  const input = asRecord(rawInput);
  switch (name) {
    case "get_daily_series": {
      const metrics = input["metrics"];
      if (!Array.isArray(metrics)) return "block";
      return metrics.some(
        (m) => typeof m === "string" && HEALTH_DAILY_METRICS.has(m),
      )
        ? "block"
        : "pass";
    }
    case "habit_correlation":
      return habitCorrelationMetric(input["against"]) === "workouts"
        ? "block"
        : "pass";
    case "compare_weeks": {
      const modules = input["modules"];
      // Порожній/відсутній список = «усі 4» на клієнті, тобто з health.
      if (!Array.isArray(modules) || modules.length === 0) return "block";
      return modules.some((m) => m === "fizruk" || m === "nutrition")
        ? "block"
        : "pass";
    }
    case "export_module_data": {
      const mod = String(input["module"] ?? "")
        .toLowerCase()
        .trim();
      return mod === "fizruk" || mod === "nutrition" ? "block" : "pass";
    }
    case "remember":
      // Категорія health-типу, або `goal` із фактом про вагу.
      return isHealthMemoryEntry(input["category"], input["fact"])
        ? "block"
        : "pass";
    case "my_profile":
      return isHealthMemoryCategory(input["category"])
        ? "block"
        : "filter-lines";
    case "morning_briefing":
    case "weekly_summary":
    case "undo_last_action":
      return "filter-lines";
    default:
      return NON_HEALTH_REF_TOOL_NAMES.has(name) ||
        Object.hasOwn(HEALTH_NEUTRAL_TOOL_NAMES, name)
        ? "pass"
        : "block";
  }
}

/**
 * `undoHandlers.ts` повертає «Скасовано: <summary>», а summary це початок
 * тексту результату мутатора, тобто для Фізрука чи Харчування вага, підходи
 * чи калорії. Без згоди лишаємо сам факт відкату.
 */
const UNDO_DONE_RESULT = /^Скасовано: /;
export const HEALTH_CONSENT_UNDO_NOTICE = "Скасовано останню дію.";

function filterHealthLines(name: string, text: string): string {
  if (name === "undo_last_action") {
    return UNDO_DONE_RESULT.test(text) ? HEALTH_CONSENT_UNDO_NOTICE : text;
  }
  const drop =
    name === "my_profile"
      ? isHealthProfileEntryLine
      : (l: string) => BRIEFING_HEALTH_LINE.test(l);
  return text
    .split("\n")
    .filter((l) => !drop(l))
    .join("\n");
}

interface ToolUseLike {
  id: string;
  name: string;
  input?: unknown;
}

function collectToolUses(
  toolCallsRaw: ReadonlyArray<unknown>,
): Map<string, ToolUseLike> {
  const map = new Map<string, ToolUseLike>();
  for (const b of toolCallsRaw) {
    const block = asRecord(b);
    if (
      block["type"] === "tool_use" &&
      typeof block["id"] === "string" &&
      typeof block["name"] === "string"
    ) {
      map.set(block["id"], {
        id: block["id"],
        name: block["name"],
        input: block["input"],
      });
    }
  }
  return map;
}

/**
 * Round-trip без згоди: замінює `content` health-результатів текстом-дією
 * (`HEALTH_CONSENT_TOOL_NOTICE`), а в змішаних вирізає health-рядки. Мапінг
 * `tool_use_id → tool` береться з `tool_calls_raw`, який уже пройшов
 * провенанс-перевірку (`validateToolCallsRawProvenance`). Вхід не мутується.
 */
export function redactHealthToolResults<
  R extends { tool_use_id: string; content?: unknown },
>(toolResults: ReadonlyArray<R>, toolCallsRaw: ReadonlyArray<unknown>): R[] {
  const uses = collectToolUses(toolCallsRaw);
  return toolResults.map((r) => {
    const use = uses.get(r.tool_use_id);
    if (!use) return r;
    const verdict = classifyToolUse(use.name, use.input);
    if (verdict === "pass") return r;
    if (verdict === "block") {
      const saved =
        use.name === "remember" &&
        typeof r.content === "string" &&
        REMEMBER_SAVED_RESULT.test(r.content);
      return {
        ...r,
        content: saved
          ? HEALTH_CONSENT_REMEMBER_SAVED_NOTICE
          : HEALTH_CONSENT_TOOL_NOTICE,
      };
    }
    return typeof r.content === "string"
      ? { ...r, content: filterHealthLines(use.name, r.content) }
      : r;
  });
}

/**
 * Обнуляє `input` health-`tool_use`, який їде назад у модель у відтвореній
 * асистентській репліці: аргументи `log_meal`/`log_weight` — це ті самі
 * дані, які ми щойно не віддали через `tool_result`.
 */
export function redactHealthToolCalls(
  toolCallsRaw: ReadonlyArray<unknown>,
): unknown[] {
  return toolCallsRaw.map((b) => {
    const block = asRecord(b);
    if (
      block["type"] === "tool_use" &&
      typeof block["name"] === "string" &&
      classifyToolUse(block["name"], block["input"]) === "block"
    ) {
      return { ...block, input: {} };
    }
    return b;
  });
}

/**
 * Коуч без згоди: знімок і памʼять без Фізрука/Харчування, кореляції
 * (крос-модульні, зшивають health з рештою) скинуті. Фінанси й звички
 * лишаються — повідомлення дня не ламається, лише вужчає. Вхід не мутується.
 *
 * `overallRecommendations` скидаються разом із кореляціями: це рядки, які
 * модель написала на минулих дайджестах по ВСІХ модулях одразу («спи більше»,
 * «добери білок»), і відділити в них health від фінансів нічим. Дайджест,
 * зібраний до відкликання згоди, інакше ніс би їх у промпт коуча далі.
 */
export function stripHealthFromCoachInput(input: {
  snapshot: CoachSnapshot;
  memory: CoachMemory | null;
}): { snapshot: CoachSnapshot; memory: CoachMemory | null } {
  const {
    fizruk: _fizruk,
    nutrition: _nutrition,
    ...snapshot
  } = input.snapshot ?? {};
  const memory = input.memory
    ? {
        ...input.memory,
        weeklyDigests: Array.isArray(input.memory.weeklyDigests)
          ? input.memory.weeklyDigests.map((d) => ({
              ...d,
              fizruk: null,
              nutrition: null,
              correlations: [],
              overallRecommendations: [],
            }))
          : input.memory.weeklyDigests,
      }
    : null;
  return { snapshot, memory };
}
