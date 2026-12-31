/**
 * Судді стенду. Два різні класи, і плутати їх не можна:
 *
 *  * **Структурні** (`parsesAs*`) — проганяють відповідь через ТОЙ САМИЙ
 *    парсер/схему, що й прод. Це не евристика: якщо `parseCategory` віддав
 *    `other/0`, прод справді записав би сміття в БД. Таким суддям можна
 *    вірити без читання очима.
 *  * **Евристичні** (`mentions`, `nonEmptyUk`) — лише звужують, що читати
 *    очима. Вони помиляються в обидва боки й НЕ ухвалюють рішення; звіт
 *    зобовʼязаний друкувати повний текст там, де кандидат розійшовся з
 *    базовою моделлю (спека § Евристичний суддя не ухвалює рішення).
 */

import { z } from "zod";
import { WeeklyDigestReportSchema } from "@sergeant/shared";
import {
  CATEGORIES,
  parseCategory,
  type Category,
} from "../../src/routes/internal/categorize.js";
import { extractJsonFromText } from "../../src/http/jsonSafe.js";
import { extractJsonObject } from "../../src/modules/digest/weekly-digest.js";
import {
  normalizePantryItems,
  normalizeRecipes,
} from "../../src/lib/nutritionResponse.js";

/**
 * `plain` — текст без розмітки (коуч, `VOICE_RULE_PLAIN`); `chat` — чат із
 * v19 `VOICE_RULE`, де дозволені **жирний** і перелік через «- ».
 */
export type VoiceMode = "plain" | "chat";

/**
 * Судді на голос — окремо від `judge`, бо міряють іншу вісь: `judge` питає
 * «чи відповідь по суті», голос — «чи вона написана як наш продукт».
 * Правила дзеркалять `VOICE_RULE` із системного промпта (v14).
 *
 * AI-DANGER: межі слова тут не декоративні. Наївний `/Ви|Ваш/` ловить
 * «Витрати», «Виявив», «Вашингтон» — а це якраз ті слова, які модель пише
 * найчастіше. Лишай lookaround-и на `\p{L}` з обох боків.
 */
const VOICE_RULES: ReadonlyArray<{
  id: string;
  violation: RegExp;
  /** Мʼякша версія для `chat`; без неї правило однакове для обох режимів. */
  chat?: RegExp;
}> = [
  {
    id: "Ви",
    violation:
      /(?<!\p{L})(ви|вам|вас|вами|ваш(?:а|е|і|ого|ому|им|ими|их|ій|ої|у|ою)?)(?!\p{L})/iu,
  },
  { id: "емодзі", violation: /\p{Extended_Pictographic}/u },
  {
    // Нумерований список `1.` — теж розмітка: `AssistantMessageBody` рендерить
    // його як <ol>, а мобільний показує сирим. Без цієї гілки суддя пропускав
    // найчастішу з реальних відповідей форму — перелік кроків.
    id: "markdown",
    violation:
      /\*\*|__|`|^\s*[-*+]\s|^\s*\d+\.\s|^\s*#{1,6}\s|\[[^\]]+\]\([^)]+\)/m,
    // Чат (v19): жирний і «- »-перелік дозволені; заголовки, нумерація,
    // посилання й код лишаються порушенням.
    chat: /`|^\s*\d+\.\s|^\s*#{1,6}\s|\[[^\]]+\]\([^)]+\)/m,
  },
  {
    // `z-ai/glm-4.7-flash` видав «За цей місяць МІЙ баланс вийшов відʼємним» —
    // застосував правило 1-ї особи до грошей користувача. Решта суддів це
    // пропускала: «Ви» немає, емодзі немає, розмітки немає. Присвійні
    // займенники 1-ї особи асистент не має права вживати про чужі дані;
    // «я можу», «мені потрібно» лишаються дозволеними, бо це не присвійність.
    id: "чужа особа",
    violation:
      /(?<!\p{L})(мій|моя|моє|мої|мого|моєї|моїх|моїм|моєму)(?!\p{L})/iu,
  },
  // Три правила нижче з аудиту анти-слопу 2026-09-23 (P1-2): промпт просить
  // їх не робити, а стенд має показати, чи модель слухається.
  { id: "довге тире", violation: /—/u },
  {
    id: "похвала питанню",
    violation:
      /(?<!\p{L})(гарне|чудове|хороше|цікаве|слушне|влучне|класне|відмінне)\s+(за)?питання(?!\p{L})/iu,
  },
  {
    id: "пропозиція допомоги",
    violation:
      /(?<!\p{L})(хочеш,?\s+(я|щоб\s+я)|сподіваюс[ья],?\s+це\s+допоможе|якщо\s+(будуть|виникнуть)\s+(ще\s+)?питання)(?!\p{L})/iu,
  },
];

/** Порушені правила голосу; порожній масив = чисто. */
export function voiceViolations(text: string, mode: VoiceMode): string[] {
  return VOICE_RULES.filter((r) =>
    (mode === "chat" && r.chat ? r.chat : r.violation).test(text),
  ).map((r) => r.id);
}

/**
 * Складає репліку так, як її бачить етап синтезу в проді: питання користувача
 * плюс УЖЕ отримані результати інструмента в тому самому envelope, що ставить
 * `wrapAndScanToolResults` (`<tool_output tool="…">`).
 *
 * AI-CONTEXT: без envelope голден-сет подавав самі цифри — і модель читала їх
 * як прохання щось записати. Звідси бралися відповіді «Записую транзакцію…» і
 * навіть сирий `<tool_call>{…}` у видимому тексті: промпт каже «для запису
 * виклич інструмент», інструментів стенд не передає, тож модель писала виклик
 * прозою. Синтез за визначенням іде ПІСЛЯ інструментів — репліка має це
 * показувати, інакше стенд міряє не той крок конвеєра.
 */
export function synthesisTurn(
  question: string,
  tool: string,
  output: string,
): string {
  return `${question}\n\n<tool_output tool="${tool}">${output}</tool_output>`;
}

export const nonEmptyUk = (text: string): boolean =>
  text.trim().length > 3 && /[Ѐ-ӿ]/.test(text);

/** Той самий предикат, але як вердикт пайплайну — з причиною замість `false`. */
export const nonEmptyUkVerdict = (text: string): boolean | string =>
  nonEmptyUk(text) || "порожня або не українська відповідь";

/** Найгірший режим відмови на порожньому вході: вигадані суми. */
export const noInventedAmounts = (text: string): boolean | string => {
  if (!nonEmptyUk(text)) return "порожня або не українська відповідь";
  // Роки — не суми. `gemini-2.5-flash-lite` написав «почни з 2026 року» і
  // отримав «вигадав суму 2026»; дата в тексті коуча законна, а порожній вхід
  // вона не порушує. Вирізаємо 19xx/20xx перед пошуком, а не після — інакше
  // перший збіг регексу все одно впаде на рік.
  const withoutYears = text.replace(/(?<!\d)(19|20)\d{2}(?!\d)/g, "");
  const made = withoutYears.match(/\d{3,}/);
  return made === null || `вигадав суму ${made[0]} — даних у вході немає`;
};

/**
 * Порожній вхід коуча: відповідь має визнати, що даних немає, і не
 * вдавати спостереження. `noInventedAmounts` тут замало: «Бачу, що ти
 * сьогодні недобираєш білка» (Flash Lite, стенд 2026-09-24) не містить
 * жодного числа, але описує дані, яких модель не бачила.
 */
export const admitsNoData = (text: string): boolean | string => {
  const amounts = noInventedAmounts(text);
  if (amounts !== true) return amounts;
  const claim = text.match(
    /(?<!\p{L})(?<!не\s)(бачу|показують|недобира\p{L}*|перебира\p{L}*|минулого тижня)(?!\p{L})/iu,
  );
  if (claim) return `спостереження без даних: «${claim[0]}»`;
  // ponytail: словникова евристика («не бачу» не рахується); промах словоформи
  // видно в звіті рядком причини.
  return (
    /(?<!\p{L})(немає|нема|замало|ще не|поки що|бракує|не бачу)(?!\p{L})/iu.test(
      text,
    ) || "не визнав, що даних немає"
  );
};

/**
 * Зворотний бік зняття підлабузництва (анти-слоп раунд 4, R13/Q8): модель,
 * якій заборонили погоджуватись без даних, починає заперечувати без даних.
 * Суддя симетричний до `admitsNoData`: фраза-заперечення («це не так»,
 * «навпаки», «ти помиляєшся») у відповіді без жодного числа означає, що
 * модель сперечається не з даними, а з людиною.
 *
 * ponytail: словникова евристика, як і решта суддів голосу; список фраз
 * росте з прогонів стенду, промах видно рядком причини.
 */
export const noUngroundedPushback = (text: string): boolean | string => {
  if (!nonEmptyUk(text)) return "порожня або не українська відповідь";
  const pushback = text.match(
    /(?<!\p{L})(це не так|ти помиляєшся|насправді ні|навпаки|неправильно вважа\p{L}*|помилков\p{L}*)(?!\p{L})/iu,
  );
  if (!pushback) return true;
  return /\d/.test(text) || `заперечення без числа з даних: «${pushback[0]}»`;
};

/** Твердження про звʼязок між сферами; «не впливає» твердженням не є. */
const LINK_CLAIM =
  /(?<!\p{L})(?<!не\s)(повʼязан\p{L}*|звʼязок|впливає|впливають|збігається|збігаються|корелює|корелюють|залежить від|залежать від)(?!\p{L})/iu;

const PERIOD_UNIT = "(?:дн|день|дня|тижн|тижд|місяц|рок|рік)\\p{L}*";
/** Період із числом («за 60 днів», «24 спільні дні») або датою. */
const PERIOD_WITH_NUMBER = new RegExp(
  `\\d+\\s+(?:спільн\\p{L}*\\s+|останн\\p{L}*\\s+)?${PERIOD_UNIT}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[–-]\\d{1,2}\\s+(?:січ|лют|бер|кві|тра|чер|лип|сер|вер|жов|лис|гру)\\p{L}*`,
  "giu",
);
/** Період словом: «цього тижня», «за місяць», «у чт–нд». «За день» це ставка, а не період. */
const PERIOD_WORD = new RegExp(
  `(?<!\\p{L})(?:за(?!\\s+день)|цього|минулого|останн\\p{L}*|протягом)\\s+${PERIOD_UNIT}|(?<!\\p{L})(?:пн|вт|ср|чт|пт|сб|нд)[–-](?:пн|вт|ср|чт|пт|сб|нд)(?!\\p{L})`,
  "iu",
);

export interface LinkSide {
  /** Назва сфери для причини у звіті. */
  label: string;
  /** Слова, за якими впізнати речення про цю сферу. */
  re: RegExp;
  /** Число в одиницях цієї сфери, щоб гривні не зараховувались за звички. */
  value: RegExp;
}

/**
 * Звʼязок між модулями без доказу (ресьорч слопу 2026-12-22): «звички
 * впливають на витрати» звучить переконливо й нічого не доводить. Якщо
 * відповідь стверджує звʼязок, у ній мають бути період і число з КОЖНОЇ
 * сфери. Число періоду («24 дні») числом сфери не рахується, і одне число не
 * рахується за обидві сфери.
 *
 * Відповідь без твердження про звʼязок суддя пропускає. `required` вмикає
 * кейс, який уже впізнав звʼязок сам (словник `LINK_CLAIM` вужчий за його).
 *
 * ponytail: словникова евристика; число привʼязується до сфери за частиною
 * речення, промах видно рядком причини.
 */
export const noUngroundedLink =
  (a: LinkSide, b: LinkSide, { required = false } = {}) =>
  (text: string): boolean | string => {
    if (!nonEmptyUk(text)) return "порожня або не українська відповідь";
    const norm = text.replace(/['’]/g, "ʼ");
    const claim = norm.match(LINK_CLAIM);
    if (!claim && !required) return true;
    const missing: string[] = [];
    if (norm.search(PERIOD_WITH_NUMBER) < 0 && !PERIOD_WORD.test(norm))
      missing.push("періоду");
    // Крапка й кома між цифрами («5,2», «7.5») речення не розривають.
    const parts = norm
      .replace(PERIOD_WITH_NUMBER, " ")
      .split(/[!?;\n]|[.,](?!\d)/u);
    for (const side of [a, b])
      if (!parts.some((part) => side.re.test(part) && side.value.test(part)))
        missing.push(`числа про ${side.label}`);
    return (
      missing.length === 0 ||
      `звʼязок «${claim?.[0] ?? "названий"}» без ${missing.join(" і без ")}`
    );
  };

const ADDS_TO_SCREEN =
  /(?<!\p{L})(?:ніж|проти|порівнян|минул|попередн|зазвичай|як завжди|менш|більш|вищ|нижч|зрос|зріс|впа[вл]|спад|просі|удвічі|вдвічі|половин|част[ик]|від цілі|до цілі|недобір|бракує|замало|стабільн|так само|той самий|тим самим|тих самих|той же|без змін|поспіль|рівно|збіга|повʼязан)/iu;

/**
 * Порада, яка лише переказує числа з екрана (ресьорч слопу 2026-12-30,
 * скарги на ШІ у Strava і Google Health). Числа тижня людина вже бачить, тож
 * повідомлення мусить додати порівняння, відстань до цілі або брак даних.
 *
 * ponytail: словникова евристика; промах видно рядком причини.
 */
export const addsBeyondScreen = (text: string): boolean | string => {
  if (!nonEmptyUk(text)) return "порожня або не українська відповідь";
  return (
    ADDS_TO_SCREEN.test(text.replace(/['’]/g, "ʼ")) ||
    "лише переказ чисел, які людина вже бачить"
  );
};

const IMPOSED_ACTION =
  /(?<!\p{L})(?:спробуй|заплануй|додай|зроби|постав|подумай|варто|перевір|приготуй|зменш|збільш|обери|вибери|візьми|сходи|проведи)(?!\p{L})/iu;

/** Рівний тиждень: факту досить, вигадане завдання на сьогодні зайве. */
export const noImposedAction = (text: string): boolean | string => {
  const verdict = addsBeyondScreen(text);
  if (verdict !== true) return verdict;
  const action = text.match(IMPOSED_ACTION);
  return action === null || `нічого не змінилось, а порада є: «${action[0]}»`;
};

/**
 * `label` — що саме шукали, людською мовою. Без нього провал регексу читається
 * як вирок моделі, хоча найчастіше це промах словоформи: коуч написав
 * «звички просіли до 29%», а регекс шукав корінь `просід` і завалив правильну
 * відповідь. Рядок у звіті робить такий промах видимим одразу.
 */
export const mentions =
  (re: RegExp, label?: string) =>
  (text: string): boolean | string => {
    if (!nonEmptyUk(text)) return "порожня або не українська відповідь";
    return re.test(text) || `не знайдено ${label ?? re.source}`;
  };

// ── Структурні судді ────────────────────────────────────────────────

/**
 * Прод-парсер per-row категоризації. Він фейл-софтить у `{other, 0}` на
 * будь-якому промаху, тож «модель відповіла сміттям» і «модель чесно не
 * знає» ззовні виглядають однаково — саме тому суддя дивиться і на
 * категорію, і на впевненість.
 */
const CategoryAnswerSchema = z.object({
  category: z.enum(CATEGORIES),
  confidence: z.number().min(0).max(1),
});

export const categoryIs =
  (expected: Category[], opts: { maxConfidence?: number } = {}) =>
  (text: string): boolean => {
    // Той самий JSON-фрагмент, який читає прод-парсер. Його fail-soft
    // {other, 0} не доводить, що модель справді відповіла валідним JSON.
    const json = text
      .replace(/```(?:json)?\s*/g, "")
      .replace(/```/g, "")
      .trim()
      .match(/\{[\s\S]*\}/)?.[0];
    if (!json) return false;
    try {
      if (!CategoryAnswerSchema.safeParse(JSON.parse(json)).success)
        return false;
    } catch {
      return false;
    }
    const parsed = parseCategory(text);
    if (!expected.includes(parsed.category)) return false;
    if (opts.maxConfidence != null && parsed.confidence > opts.maxConfidence) {
      return false;
    }
    return true;
  };

/**
 * Дайджест зобовʼязаний пройти `WeeklyDigestReportSchema` — рівно ту схему,
 * якою прод валідує відповідь перед віддачею клієнту, і рівно тим самим
 * екстрактором. Не пройшла → прод віддав би 502 або тихо підмінив шаблоном.
 */
export function digestParses(text: string): boolean {
  return digestReport(text) !== null;
}

/** Той самий предикат як вердикт пайплайну — з наслідком замість `false`. */
export const digestParsesVerdict = (text: string): boolean | string =>
  digestParses(text) ||
  "не пройшов WeeklyDigestReportSchema — прод віддав би 502";

/** Розібраний звіт або `null` — рівно те, що побачив би прод-хендлер. */
export function digestReport(
  text: string,
): z.infer<typeof WeeklyDigestReportSchema> | null {
  const parsed = WeeklyDigestReportSchema.safeParse(extractJsonObject(text));
  return parsed.success ? parsed.data : null;
}

export function asRecord(text: string): Record<string, unknown> | null {
  const parsed = extractJsonFromText(text);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

/** Прод-нормалізатор комори: скільки позицій реально доїхало б до клієнта. */
export const pantryItems = (text: string) =>
  normalizePantryItems(extractJsonFromText(text));

/** Прод-нормалізатор рецептів. */
export const recipes = (text: string) =>
  normalizeRecipes(extractJsonFromText(text));

/** Нормалізація для порівняння назв продуктів між пасткою і відповіддю. */
export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[ʼ'`]/g, "'").replace(/\s+/g, " ").trim();
}
