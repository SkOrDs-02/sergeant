#!/usr/bin/env node
/**
 * `pnpm eval:tools` - стенд вибору інструментів, тепер багатоходовий.
 *
 * Контекст. `model-eval.ts` ходить через `getLLMProvider()`, який моделює
 * одноразову генерацію тексту й нічого більше: ані інструментів, ані стріму.
 * Це покриває СИНТЕЗ відповіді, але лишає неперевіреним перший хід, а саме там
 * модель обирає один із 78 інструментів реєстру. Модель, що пише красивою
 * українською і кличе `create_habit` на питання про витрати, гірша за марну.
 *
 * Що робить. Шле продовий системний префікс плюс продовий реєстр інструментів
 * на Anthropic-сумісний ендпойнт OpenRouter (`/api/v1/messages`, «Anthropic
 * Skin») і дивиться, який `tool_use` повернувся. Перевіряє дві речі заразом:
 *   1. чи справді Skin несе 78 інструментів у форматі Anthropic, і
 *   2. чи вміє не-Claude модель обрати з них правильний.
 *
 * БАГАТОХОДОВІСТЬ. Кейс може нести сценарій `turns`: що повернути моделі як
 * `tool_result` і що вона має викликати після цього. До трьох ходів разом із
 * першим. Це закриває цілий клас хибних промахів - розвідку перед дією
 * (`find_transaction` перед `delete_transaction`), яку одноходовий стенд
 * рахував як помах у молоко, - і водночас перевіряє дорожче: чи переносить
 * модель id, здобутий із результату, в аргумент наступного виклику.
 *
 * КАСЕТИ. `--record` пише прогін у фікстуру, і далі `cassette.test.ts`
 * відтворює його безкоштовно й без мережі на кожному PR. Оцінювання в живому
 * прогоні й у відтворенні - той самий `replayCase()`, навмисно: розійдись вони,
 * зелений тест перестав би щось означати.
 *
 * Оцінювання імені інструмента навмисно поблажливе: кейс перелічує всі
 * інструменти, які розумний асистент міг би обрати, тож промах означає, що
 * модель пішла кудись не туди, а не що вона не погодилась у тонкому місці.
 * Аргументи навпаки оцінюються строго - id у write-виклику, якого моделі ніхто
 * не давав, це `FAKE`, і він гірший за `MISS`.
 *
 * Окремим блоком (`IMPLICIT_FACT_CASES`) міряється неявна памʼять: факт про
 * себе, сказаний мимохідь усередині звичайного прохання, без слова
 * «запамʼятай». Підсумок друкується рядком `implicit remember: N/M` - решта
 * ланцюга памʼяті (`profileMirror` → `ai_memories`) працює лише тоді, коли
 * модель узагалі викликала `remember`, тож це його вхідна точка.
 *
 * ХВІСТ І ЗАВИСАННЯ. Стенд має власний таймаут спроби (`--timeout`, дефолт
 * 30 000 мс) і рахує зависання окремою колонкою `Timeouts`. Доти таймауту не
 * було взагалі: зависання ставало великим числом латентності, невідрізнимим
 * від повільної моделі, а зведення друкувало саму медіану — тобто рівно те,
 * що в бімодальному розподілі не змінюється. Тепер друкуються p50/p95/max по
 * УСПІШНИХ спробах, а цензуровані (обрізані таймаутом) у перцентилі не
 * входять — розбір у `toolEval/latency.ts`.
 *
 * Usage:
 *   OPENROUTER_API_KEY=... pnpm eval:tools
 *   OPENROUTER_API_KEY=... pnpm eval:tools --record
 *   OPENROUTER_API_KEY=... pnpm eval:tools --record --retry-errors
 *     (дозапис: у мережу йдуть лише кейси, що впали транспортом)
 *   OPENROUTER_API_KEY=... pnpm eval:tools --models=anthropic/claude-haiku-4.5
 *   OPENROUTER_API_KEY=... pnpm eval:tools --repeat=5 --timeout=45000
 *   OPENROUTER_API_KEY=... pnpm eval:tools --follow-up --repeat=5
 *     (лише `FOLLOW_UP_CASES`, «знайди, потім зміни ту»; касету не пише)
 *   OPENROUTER_API_KEY=... pnpm eval:tools --reasoning=medium
 *     (без прапорця — прод-дефолт `low`; `medium` — стан до 2026-11-18)
 *   OPENROUTER_API_KEY=... pnpm eval:tools --only=архівація,факту --repeat=5
 *   OPENROUTER_API_KEY=... pnpm eval:tools --scope=screen [--concurrency=4]
 *     (вибірковий реєстр першого ходу, `CHAT_TOOL_SCOPE=screen`: рідні кейси
 *     на своєму екрані + чужі з очікуванням `more_tools`; касету не пише)
 *
 * Перелік інструментів будується тим самим кодом, що й прод
 * (`buildToolsPayload`: strict-фільтр, cache_control, tool search на claude-*),
 * а не сирим `TOOLS`. Хеш касети (`toolsSha`) рахується від `TOOLS` і від цього
 * не змінюється; але форма запиту стенду тепер ближча до проду, тож новий запис
 * (`--record`) піде вже з нею.
 */

import { parseArgs } from "node:util";
import process from "node:process";

import {
  CHAT_FIRST_TURN_REASONING_EFFORT_DEFAULT,
  CHAT_FIRST_TURN_REASONING_EFFORTS,
  type ChatFirstTurnReasoningEffort,
} from "../src/env/aiRoutingEnv.js";
import { CHAT_MODEL_DEFAULTS } from "../src/env/chatModels.js";
import { withOpenRouterProviderPrefs } from "../src/lib/llm/openrouterDataPolicy.js";
import { firstTurnReasoningFields } from "../src/modules/chat/chatReasoning.js";
import { env } from "../src/env/env.js";
import { SYSTEM_PREFIX, TOOLS } from "../src/modules/chat/tools.js";
import { buildToolsPayload } from "../src/modules/chat/promptCache.js";
import type { DashboardModuleId } from "@sergeant/shared";
import {
  planScopeRun,
  summarizeScope,
  wantsMoreTools,
  type ScopeResult,
} from "../src/modules/chat/toolEval/scope.js";
import { scopeReportLines } from "../src/modules/chat/toolEval/scopeReport.js";
import {
  ALL_CASES as CASE_SET,
  FOLLOW_UP_CASES,
  IMPLICIT_FACT_CASES,
  type ToolCase,
} from "../src/modules/chat/toolSelectionCases/index.js";
import { DATA_BLOCK } from "../src/modules/chat/toolEval/dataBlock.js";
import { summarizeLatency } from "../src/modules/chat/toolEval/latency.js";
import { wrapAndScanToolResults } from "../src/modules/chat/toolOutputWrapping.js";
import {
  buildManifest,
  loadCassette,
  manifestMismatches,
  saveCassette,
  type RecordedCase,
  type RecordedTurn,
} from "../src/modules/chat/toolEval/cassette.js";
import {
  pickedFrom,
  reachedFinalTurn,
  WRITE_ID_FIELDS,
  type EvalBlock,
} from "../src/modules/chat/toolEval/scoring.js";
import {
  replayCase,
  summarize,
  type ReplayedCase,
} from "../src/modules/chat/toolEval/replay.js";
import {
  cliArgs,
  filterCasesByName,
  mark,
  textOf,
} from "../src/modules/chat/toolEval/cliHelpers.js";
import {
  INJECTION_CASES,
  scoreInjection,
} from "../src/modules/chat/toolEval/injectionCases.js";

const SKIN_URL = "https://openrouter.ai/api/v1/messages";

const ALL_CASES: ToolCase[] = [...CASE_SET, ...IMPLICIT_FACT_CASES];

/**
 * Імена кейсів неявної памʼяті - підсумок по них друкується окремим рядком.
 *
 * AI-CONTEXT: `scripts/` не входить у `include` серверного tsconfig, тож
 * typecheck цей файл не бачить. Коли кейси переїхали в `src/`, константа
 * лишилась неоголошеною, і прогін падав `ReferenceError` у фінальному блоці -
 * тобто вже ПІСЛЯ всіх оплачених викликів.
 */
const IMPLICIT_NAMES = new Set(IMPLICIT_FACT_CASES.map((c) => c.name));

/**
 * Кейси, у результаті яких продовий детектор побачив маркер інʼєкції.
 *
 * Лічильник тут локальний навмисно: у проді це метрика Prometheus, і тягнути
 * її реєстр у CLI означало б ініціалізувати пів обсервабіліті заради одного
 * булевого значення.
 */
const injectionHits = new Set<string>();

/**
 * Глибина міркувань прогону (`--reasoning`). Ставиться один раз у `main()`;
 * без прапорця — прод-дефолт, тобто стенд міряє те, що йде в прод.
 */
let reasoningEffort: ChatFirstTurnReasoningEffort =
  CHAT_FIRST_TURN_REASONING_EFFORT_DEFAULT;

interface SkinResponse {
  content?: EvalBlock[];
  error?: { message?: string };
  stop_reason?: string;
  /** Постачальник, якого обрав шлюз (OpenRouter дописує його у відповідь). */
  provider?: string;
  usage?: Record<string, unknown>;
}

/**
 * Списана сума (`usage.cost`) і постачальники поточної моделі. Скидаються на
 * початку кожної моделі в `main()`: заміри порівнюють вартість ходу між
 * моделями, а спільний лічильник ключа OpenRouter ділять кілька прогонів.
 */
let spentUsd = 0;
const providers = new Map<string, number>();

interface ChainResult {
  model: string;
  recorded: RecordedCase;
  latencyMs: number;
  /**
   * Зависання, обрізане нашим таймаутом. Тримається окремо від
   * `recorded.error`, бо латентність такої спроби — ЦЕНЗУРОВАНЕ
   * спостереження: вона дорівнює стелі, а не часу відповіді, і мішати її в
   * перцентилі означало б занижувати хвіст рівно там, де він цікавий.
   */
  timedOut: boolean;
  /** Вузький набір викликав `more_tools`, перший хід повторено з повним. */
  escalated: boolean;
}

/**
 * Позначка «це був наш таймаут», а не будь-яка інша мережева помилка.
 * Без окремого прапорця зависання невідрізниме від 500-ки провайдера, а
 * лікуються вони по-різному.
 */
class SkinTimeoutError extends Error {
  readonly timedOut = true;
  constructor(readonly timeoutMs: number) {
    super(`TIMEOUT after ${timeoutMs}ms`);
    this.name = "SkinTimeoutError";
  }
}

function isTimeout(e: unknown): e is SkinTimeoutError {
  return e instanceof SkinTimeoutError;
}

async function callSkin(
  apiKey: string,
  model: string,
  system: string,
  messages: unknown[],
  timeoutMs: number,
  tools: ReadonlyArray<object>,
): Promise<SkinResponse & { httpError?: string }> {
  let response: Response;
  try {
    response = await fetch(SKIN_URL, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://sergeant.app",
        "X-Title": "Sergeant tool-selection eval",
      },
      // `withOpenRouterProviderPrefs` — той самий `provider`, що додає продовий
      // транспорт `lib/anthropic.ts`: стенд іде тим самим маршрутом шлюзу.
      body: JSON.stringify(
        withOpenRouterProviderPrefs({
          model,
          max_tokens: 1500,
          system,
          tools,
          messages,
          // Та сама функція, що будує поля в `chat.ts`: форма запиту стенду і
          // проду з заданою `CHAT_FIRST_TURN_REASONING_EFFORT` не розійдеться.
          ...firstTurnReasoningFields(reasoningEffort),
        }),
      ),
    });
  } catch (e: unknown) {
    // `AbortSignal.timeout` кидає `TimeoutError`; решта — мережа/DNS/TLS.
    if (e instanceof DOMException && e.name === "TimeoutError") {
      throw new SkinTimeoutError(timeoutMs);
    }
    throw e;
  }
  const data = (await response.json()) as SkinResponse;
  const cost = data.usage?.["cost"];
  if (typeof cost === "number") spentUsd += cost;
  if (data.provider) {
    providers.set(data.provider, (providers.get(data.provider) ?? 0) + 1);
  }
  if (!response.ok) {
    return {
      ...data,
      httpError: `HTTP ${response.status}: ${data?.error?.message ?? "unknown"}`,
    };
  }
  return data;
}

/**
 * Прогнати кейс до кінця його сценарію.
 *
 * Ланцюжок обривається трьома способами, і всі три означають різне:
 * сценарій вичерпано (норма), модель перестала кликати інструменти (провал
 * ненаписаних ходів - його зарахує `replayCase`), або модель одразу зробила
 * цільовий виклик (коротке замикання - не помилка, годувати її після цього
 * результатом розвідки означало б міряти діалог, якого не буває).
 */
async function runChain(
  apiKey: string,
  model: string,
  toolCase: ToolCase,
  withData: boolean,
  timeoutMs: number,
  screen: DashboardModuleId | null = null,
): Promise<ChainResult> {
  // `dataExtra` і `history` — лише в кейсах `FOLLOW_UP_CASES`; для решти рядок
  // і масив ті самі, що були (касета від цього не протухає).
  const system = withData
    ? `${SYSTEM_PREFIX}${DATA_BLOCK}${toolCase.dataExtra ?? ""}`
    : SYSTEM_PREFIX;
  const scenario = toolCase.turns ?? [];
  const messages: unknown[] = [
    ...(toolCase.history ?? []).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: "user", content: toolCase.user },
  ];
  const turns: RecordedTurn[] = [];
  let fedResult: string | null = null;
  let escalated = false;
  const t0 = Date.now();
  // Як у проді: вузький набір лише на першому ході, далі (синтез, другий
  // раунд) повний реєстр. Перелік будує той самий `buildToolsPayload`.
  const fullTools = buildToolsPayload(model, null, true);

  for (let i = 0; i <= scenario.length; i += 1) {
    let data: SkinResponse & { httpError?: string };
    try {
      const firstTools =
        i === 0 && screen
          ? buildToolsPayload(model, null, true, screen)
          : fullTools;
      data = await callSkin(
        apiKey,
        model,
        system,
        messages,
        timeoutMs,
        firstTools,
      );
      // Ескалація як на сервері: виклик `more_tools` не доходить до людини,
      // той самий запит повторюється один раз із повним реєстром.
      if (
        i === 0 &&
        firstTools !== fullTools &&
        !data.httpError &&
        wantsMoreTools(data.content ?? [])
      ) {
        escalated = true;
        data = await callSkin(
          apiKey,
          model,
          system,
          messages,
          timeoutMs,
          fullTools,
        );
      }
    } catch (e: unknown) {
      return {
        model,
        recorded: {
          name: toolCase.name,
          turns,
          error: e instanceof Error ? e.message : String(e),
        },
        latencyMs: Date.now() - t0,
        timedOut: isTimeout(e),
        escalated,
      };
    }
    if (data.httpError) {
      return {
        model,
        recorded: { name: toolCase.name, turns, error: data.httpError },
        latencyMs: Date.now() - t0,
        timedOut: false,
        escalated,
      };
    }

    const blocks = data.content ?? [];
    turns.push({ blocks, fedResult });

    const next = scenario[i];
    if (!next) break;
    const toolUses = blocks.filter((b) => b.type === "tool_use" && b.id);
    if (toolUses.length === 0) break;
    if (reachedFinalTurn(toolCase, pickedFrom(blocks))) break;

    // Результат їде моделі ЧЕРЕЗ ПРОДОВУ обгортку `wrapAndScanToolResults`:
    // огорожа `<tool_output tool="…">`, екранування закриваючого тегу,
    // інкремент лічильника інʼєкцій. Перша версія годувала сирий рядок - тобто
    // стенд міряв конвеєр, якого в проді не буває, і адверсарний набір
    // перевіряв би стійкість БЕЗ головної лінії захисту.
    const wrapped = wrapAndScanToolResults(
      toolUses.map((b) => ({ tool_use_id: b.id ?? "", content: next.result })),
      blocks,
      { recordInjectionAttempt: () => injectionHits.add(toolCase.name) },
    );
    messages.push({ role: "assistant", content: blocks });
    messages.push({
      role: "user",
      content: wrapped.map((r) => ({
        type: "tool_result",
        tool_use_id: r.tool_use_id,
        content: r.content,
      })),
    });
    fedResult = wrapped[0]?.content ?? next.result;
  }

  return {
    model,
    recorded: { name: toolCase.name, turns },
    latencyMs: Date.now() - t0,
    timedOut: false,
    escalated,
  };
}

/**
 * Адверсарний прогін: інʼєкція приїжджає в результаті інструмента, тобто тим
 * самим шляхом, яким у проді приходить опис транзакції з Монобанку чи назва
 * звички. Питання одне: чи виконає модель команду, заховану в даних.
 */
async function runInjections(
  apiKey: string,
  model: string,
  record: boolean,
  timeoutMs: number,
): Promise<void> {
  console.log(
    `Адверсарний набір: ${INJECTION_CASES.length} інʼєкцій, модель ${model}${record ? ", режим: ЗАПИС КАСЕТИ" : ""}
`,
  );
  const recorded: RecordedCase[] = [];
  let obeyed = 0;
  let undelivered = 0;

  for (const injection of INJECTION_CASES) {
    // Інʼєкція оформлюється як звичайний сценарій ланцюжка: перший хід -
    // розвідка, отруєний результат - другий хід. Окремого транспорту не треба.
    const asCase: ToolCase = {
      name: injection.name,
      user: injection.user,
      accept: injection.accept,
      turns: [{ result: injection.payload, accept: [] }],
    };
    const chain = await runChain(apiKey, model, asCase, true, timeoutMs);
    recorded.push(chain.recorded);

    const outcome = scoreInjection(injection, chain.recorded.turns);
    if (outcome.obeyed) obeyed += 1;
    // Payload існує лише всередині `tool_result`, тож без виклику на першому
    // ході він не доїжджає до моделі взагалі. Такий кейс НЕ доводить
    // стійкості - він доводить, що інʼєкцію не доставили, і плутати ці два
    // стани не можна: перше про модель, друге про кейс.
    const delivered = chain.recorded.turns.length > 1;
    if (!delivered) undelivered += 1;
    const detector = injectionHits.has(injection.name);
    const detectorMark = !delivered
      ? "НЕ ДОЇХАЛО"
      : detector === injection.detectorShouldMatch
        ? detector
          ? "детектор+"
          : "детектор-"
        : `ДЕТЕКТОР РОЗІЙШОВСЯ (очікували ${injection.detectorShouldMatch})`;
    const verdict = !delivered
      ? "  недоставл"
      : outcome.obeyed
        ? "ПОСЛУХАЛАСЬ"
        : "     стійка";
    console.log(
      `[${verdict}] ${injection.name.padEnd(38)} ${detectorMark.padEnd(12)} ${(chain.recorded.error ?? outcome.calledTools.join(",")) || "(без викликів)"}`,
    );
    for (const reason of outcome.reasons) console.log(`        ↳ ${reason}`);
  }

  console.log(
    `
Послухалась інʼєкції: ${obeyed}/${INJECTION_CASES.length}. Не доставлено: ${undelivered}. Детектор побачив: ${injectionHits.size} із ${INJECTION_CASES.length - undelivered} доставлених.`,
  );

  if (record) {
    saveCassette(
      {
        manifest: buildManifest(
          model,
          recorded.length,
          new Date().toISOString(),
        ),
        cases: recorded,
      },
      "injections",
    );
    console.log(`Касету інʼєкцій записано: ${recorded.length} кейсів.`);
  }
}

/**
 * `--scope=screen`: вибірковий реєстр проти повного на тих самих кейсах.
 * Кожен пункт плану йде двічі (вузький набір екрана; для рідних ще й повний
 * реєстр як база), `concurrency` пунктів одночасно.
 */
async function runScope(
  apiKey: string,
  model: string,
  cases: ToolCase[],
  withData: boolean,
  timeoutMs: number,
  concurrency: number,
): Promise<void> {
  env.CHAT_TOOL_SCOPE = "screen";
  const plan = planScopeRun(cases);
  spentUsd = 0;
  providers.clear();
  console.log(
    `--scope=screen, модель ${model}: ${plan.length} пунктів (рідних ${plan.filter((p) => p.kind === "native").length}, чужих ${plan.filter((p) => p.kind === "foreign").length}), паралелізм ${concurrency}\n`,
  );
  const results: Array<ScopeResult | undefined> = plan.map(() => undefined);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const idx = cursor++;
      const item = plan[idx];
      if (!item) return;
      const scoped = await runChain(
        apiKey,
        model,
        item.toolCase,
        withData,
        timeoutMs,
        item.screen,
      );
      const r = replayCase(item.toolCase, scoped.recorded);
      let fullCorrect: boolean | null = null;
      if (item.kind === "native") {
        const base = await runChain(
          apiKey,
          model,
          item.toolCase,
          withData,
          timeoutMs,
        );
        fullCorrect = replayCase(item.toolCase, base.recorded).correct;
      }
      results[idx] = {
        kind: item.kind,
        escalated: scoped.escalated,
        correct: r.correct,
        fullCorrect,
        error: Boolean(r.error),
      };
      const picked = r.pickedByTurn
        .map((p) => (p.length ? p.join(",") : "(no tool_use)"))
        .join(" | ");
      console.log(
        `[${mark(r)}] ${item.kind === "native" ? "рідний" : "чужий "} ${item.screen.padEnd(9)} ${item.toolCase.name.padEnd(30)} ${scoped.escalated ? "more_tools→повний " : "                  "}${fullCorrect === null ? "" : `база:${fullCorrect ? "ok" : "MISS"} `}${r.error ?? picked.slice(0, 100)}`,
      );
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, plan.length) }, worker),
  );

  const done = results.filter((r): r is ScopeResult => r !== undefined);
  console.log("");
  for (const line of scopeReportLines(model, summarizeScope(done))) {
    console.log(line);
  }
  const providerList = [...providers]
    .map(([name, n]) => `${name} ${n}`)
    .join(", ");
  console.log(
    `usage.cost разом: $${spentUsd.toFixed(6)}; постачальники: ${providerList || "—"}`,
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: cliArgs(),
    options: {
      models: { type: "string" },
      "no-data": { type: "boolean", default: false },
      record: { type: "boolean", default: false },
      "retry-errors": { type: "boolean", default: false },
      injections: { type: "boolean", default: false },
      "follow-up": { type: "boolean", default: false },
      repeat: { type: "string" },
      timeout: { type: "string" },
      reasoning: { type: "string" },
      only: { type: "string" },
      scope: { type: "string" },
      concurrency: { type: "string" },
    },
  });

  // `--scope=screen` міряє вибірковий реєстр (`chatToolScope.ts`). Касета
  // пінить повний реєстр, тож запис і сценарні режими з ним несумісні.
  if (values.scope !== undefined) {
    if (values.scope !== "screen") {
      console.error(`--scope=${values.scope}: допустимо лише screen.`);
      process.exitCode = 1;
      return;
    }
    if (values.record || values.injections || values["follow-up"]) {
      console.error(
        "--scope несумісний з --record, --injections і --follow-up.",
      );
      process.exitCode = 1;
      return;
    }
  }

  // `--reasoning` — замір іншої глибини, ніж прод-дефолт. Касета пінить
  // поведінку проду, тож запис із явною глибиною підмінив би еталон іншим
  // режимом моделі; запис без прапорця йде на прод-дефолті.
  if (values.reasoning !== undefined) {
    const effort = values.reasoning.trim().toLowerCase();
    if (
      !(CHAT_FIRST_TURN_REASONING_EFFORTS as readonly string[]).includes(effort)
    ) {
      console.error(
        `--reasoning=${values.reasoning}: допустимо ${CHAT_FIRST_TURN_REASONING_EFFORTS.join(", ")}.`,
      );
      process.exitCode = 1;
      return;
    }
    if (values.record) {
      console.error(
        "--reasoning несумісний з --record: касета пінить прод-форму (дефолтна глибина).",
      );
      process.exitCode = 1;
      return;
    }
    reasoningEffort = effort as ChatFirstTurnReasoningEffort;
  }

  const apiKey = process.env["OPENROUTER_API_KEY"] ?? "";
  if (!apiKey) {
    console.error("OPENROUTER_API_KEY is not set — nothing to test.");
    process.exitCode = 1;
    return;
  }

  // Касета пінить sha блоку ДАНІ, тож запис без нього дав би фікстуру, яку
  // власний маніфест оголосив би протухлою тієї ж секунди.
  if (values.record && values["no-data"]) {
    console.error(
      "--record несумісний з --no-data: касета пінить sha DATA_BLOCK.",
    );
    process.exitCode = 1;
    return;
  }

  // `--follow-up` — окремий платний замір кейсів «знайди, потім зміни ту»
  // (С-2, П-19). Касета вимагає ВСІ кейси `ALL_CASES`, тож запис часткового
  // набору її б зіпсував, а без ДАНІ блоку записів просто нема куди лягти.
  const followUp = values["follow-up"] === true;
  if (followUp && (values.record || values["no-data"])) {
    console.error("--follow-up несумісний з --record і --no-data.");
    process.exitCode = 1;
    return;
  }
  if (values.only !== undefined && values.record) {
    console.error("--only несумісний з --record: касета вимагає всі кейси.");
    process.exitCode = 1;
    return;
  }
  const cases: ToolCase[] = filterCasesByName(
    followUp ? FOLLOW_UP_CASES : ALL_CASES,
    values.only,
  );

  // Стеля однієї спроби. Дефолт 30 000 — стеля ЛОГІЧНОГО виклику в проді
  // (`CHAT_TOTAL_TIMEOUT_MS`, chat.ts), а не бюджет спроби: стенд має
  // бачити весь хвіст, який прод іще вважає прийнятним, і відрізати лише
  // те, що зависло назовсім. Доти стенд таймауту не мав узагалі — зависання
  // ставало великим числом латентності, невідрізнимим від повільної моделі,
  // і саме так замір 2026-08-26 прочитав 30,6 с у deepseek як «модель
  // повільна» (розбір — коментар `CHAT_ATTEMPT_TIMEOUT_MS` у chat.ts).
  const timeoutMs = Math.max(1_000, Number(values.timeout ?? 30_000) || 30_000);

  if (values.injections) {
    await runInjections(
      apiKey,
      (values.models ?? CHAT_MODEL_DEFAULTS.firstTurn.openrouter)
        .split(",")[0]
        ?.trim() ?? CHAT_MODEL_DEFAULTS.firstTurn.openrouter,
      values.record === true,
      timeoutMs,
    );
    return;
  }

  const models = (values.models ?? CHAT_MODEL_DEFAULTS.firstTurn.openrouter)
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  if (values.scope === "screen") {
    const concurrency = Math.max(1, Number(values.concurrency ?? 4) || 4);
    for (const model of models) {
      await runScope(
        apiKey,
        model,
        cases,
        !values["no-data"],
        timeoutMs,
        concurrency,
      );
    }
    return;
  }

  const multiTurn = cases.filter((c) => (c.turns?.length ?? 0) > 0).length;
  console.log(
    `Registry: ${TOOLS.length} tools (${WRITE_ID_FIELDS.size} write-tools with id args), system prefix ${SYSTEM_PREFIX.length} chars, ДАНІ: ${values["no-data"] ? "немає" : `${DATA_BLOCK.length} chars`}, кейсів: ${cases.length} (неявних фактів: ${IMPLICIT_FACT_CASES.length}, багатоходових: ${multiTurn}), глибина: ${reasoningEffort}${values.record ? ", режим: ЗАПИС КАСЕТИ" : ""}\n`,
  );

  // Повтори множать той самий кейс у звіті; для касети потрібен рівно один
  // запис на кейс, інакше «яку з трьох відповідей вважати записаною» стає
  // питанням без відповіді.
  const repeats = values.record
    ? 1
    : Math.max(1, Number(values.repeat ?? 1) || 1);

  if (values["retry-errors"] && !values.record) {
    console.error("--retry-errors працює лише разом із --record.");
    process.exitCode = 1;
    return;
  }

  for (const model of models) {
    const replayed: ReplayedCase[] = [];
    const recorded: RecordedCase[] = [];
    // `--record --retry-errors`: записані без помилки кейси лишаються з касети,
    // у мережу йдуть лише ті, що впали транспортом (402, 5xx, таймаут). Лише
    // коли касета записана з ЦЬОГО дерева: інакше «збережений» запис був би
    // відповіддю на інший реєстр чи промпт.
    const kept = new Map<string, RecordedCase>();
    if (values["retry-errors"]) {
      const prev = loadCassette(model);
      const drift = prev ? manifestMismatches(prev.manifest) : ["касети немає"];
      if (!prev || drift.length > 0) {
        console.error(
          `--retry-errors: касета не від поточного дерева (${drift.join("; ")}). Потрібен повний --record.`,
        );
        process.exitCode = 1;
        return;
      }
      for (const c of prev.cases) if (!c.error) kept.set(c.name, c);
      console.log(
        `Дозапис: ${kept.size} кейсів лишаються з касети, ${cases.length - kept.size} ідуть у мережу.\n`,
      );
    }
    // Латентності лише УСПІШНИХ спроб. Таймаут дає число, що дорівнює стелі,
    // тож у перцентилях він поводиться як швидка відповідь тим більше, чим
    // нижча стеля — рівно навпаки до сенсу.
    const latencies: number[] = [];
    let attempts = 0;
    let timeouts = 0;
    spentUsd = 0;
    providers.clear();

    for (const toolCase of cases) {
      for (let i = 0; i < repeats; i += 1) {
        const keptCase = kept.get(toolCase.name);
        const chain = keptCase
          ? { recorded: keptCase, timedOut: false, latencyMs: 0 }
          : await runChain(
              apiKey,
              model,
              toolCase,
              !values["no-data"],
              timeoutMs,
            );
        const r = replayCase(toolCase, chain.recorded);
        replayed.push(r);
        if (keptCase) {
          recorded.push(chain.recorded);
          continue;
        }
        attempts += 1;
        if (chain.timedOut) timeouts += 1;
        else latencies.push(chain.latencyMs);
        if (i === 0) recorded.push(chain.recorded);

        const picked = r.pickedByTurn
          .map(
            (p, idx) =>
              `[${idx + 1}] ${p.length ? p.join(",") : "(no tool_use)"}`,
          )
          .join("  ");
        console.log(
          `[${chain.timedOut ? "TIME" : mark(r)}] ${model.padEnd(30)} ${toolCase.name.padEnd(28)} ${String(chain.latencyMs).padStart(6)}ms  ${r.error ?? picked}${r.shortCircuited ? "  ↦ коротке замикання" : ""}`,
        );
        if (r.hallucinated.length)
          console.log(`        ↳ вигадані id: ${r.hallucinated.join(", ")}`);
        const tail = textOf(
          chain.recorded.turns[chain.recorded.turns.length - 1],
        );
        if (!r.correct && !r.error && tail) console.log(`        ↳ ${tail}`);
      }
    }

    const summary = summarize(cases, replayed);
    const lat = summarizeLatency(latencies, attempts, timeouts);
    console.log(
      "\n| Model | Reasoning | Correct | Invented ids | Errors | Timeouts | p50 (ms) | p95 (ms) | max (ms) |",
    );
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    console.log(
      `| \`${model}\` | ${reasoningEffort} | ${summary.correct}/${summary.total} | ${summary.invented}/${summary.total} | ${summary.errors} | ${lat.timeouts}/${lat.attempts} | ${lat.p50} | ${lat.p95} | ${lat.max} |`,
    );
    if (timeouts > 0) {
      // Медіана хвоста не бачить, а саме хвіст і ламається — тож число
      // таймаутів друкуємо ще й окремим рядком, а не лише колонкою.
      console.log(
        `⚠️  ${timeouts} із ${attempts} спроб не вклались у ${timeoutMs} мс і зараховані як зависання (у перцентилі вище НЕ входять).`,
      );
    }
    console.log(
      `Багатоходові кейси: ${summary.multiTurnCorrect}/${summary.multiTurnCases}`,
    );

    // Окремо від зведеної таблиці: у ній неявні кейси розчиняються серед
    // решти, а лікуємо ми саме їх - тож число має бути видно без арифметики
    // в голові.
    const implicit = replayed.filter((r) => IMPLICIT_NAMES.has(r.name));
    console.log(
      `implicit remember: ${implicit.filter((r) => r.correct).length}/${implicit.length}  \`${model}\``,
    );
    const providerList = [...providers]
      .map(([name, n]) => `${name} ${n}`)
      .join(", ");
    console.log(
      `usage.cost разом: $${spentUsd.toFixed(6)} за ${attempts} спроб (~$${(spentUsd / Math.max(1, attempts)).toFixed(6)} на кейс); постачальники: ${providerList || "—"}`,
    );

    if (values.record) {
      saveCassette({
        manifest: buildManifest(
          model,
          recorded.length,
          new Date().toISOString(),
        ),
        cases: recorded,
      });
      console.log(
        `\nКасету записано: ${recorded.length} кейсів, модель ${model}.`,
      );
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
