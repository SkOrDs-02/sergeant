/**
 * Прогін `eval:tools --scope=screen`: вибірковий реєстр першого ходу
 * (`chatToolScope.ts`, `CHAT_TOOL_SCOPE=screen`) проти повного.
 *
 * Чисті функції без мережі й env: план прогону, склад payload-у, зведення. Живий
 * цикл (виклики шлюзу) лишається в `scripts/tool-selection-eval.ts`.
 *
 * Два види кейсів:
 *  - РІДНІ: чат відкрито на екрані того модуля, чиїх інструментів чекає кейс.
 *    Очікування: правильний інструмент уже у вузькому наборі, без `more_tools`.
 *    Ескалація тут - зайва (погіршує латентність і гроші).
 *  - ЧУЖІ: екран інший. Очікування: модель викликає `more_tools`, і після
 *    ескалації (повний реєстр) обирає правильний інструмент.
 */

import { DASHBOARD_MODULE_IDS, type DashboardModuleId } from "@sergeant/shared";
import { buildToolsPayload } from "../promptCache.js";
import { toolModuleOf } from "../tools.js";
import type { ToolCase } from "../toolSelectionCases/index.js";

export type ScopeKind = "native" | "foreign";

export interface ScopePlanItem {
  toolCase: ToolCase;
  screen: DashboardModuleId;
  kind: ScopeKind;
}

/** Скільки чужих кейсів брати з кожного рідного модуля. */
const FOREIGN_PER_MODULE = 2;

/**
 * Рідний модуль кейса: єдиний модуль інструментів з `accept` (і з `accept`
 * ходів ланцюжка). `null` - кейс без модуля (крос-модульний, памʼять, балачка)
 * або з інструментами кількох модулів: екрана для нього немає.
 */
export function nativeModuleOf(toolCase: ToolCase): DashboardModuleId | null {
  const names = [
    ...toolCase.accept,
    ...(toolCase.turns ?? []).flatMap((t) => t.accept),
  ];
  const modules = new Set<DashboardModuleId>();
  for (const name of names) {
    const m = toolModuleOf(name);
    if (m) modules.add(m);
  }
  if (modules.size !== 1) return null;
  // Кейс, де правильна відповідь - відмова/без інструмента, у скоуп не входить.
  if (toolCase.expectNoTool) return null;
  return [...modules][0] ?? null;
}

/**
 * План прогону: усі рідні кейси на своєму екрані плюс чужі. Чужі вибираються
 * детерміновано: перші `FOREIGN_PER_MODULE` рідні кейси кожного модуля стають
 * чужими на екрані НАСТУПНОГО модуля (по колу `DASHBOARD_MODULE_IDS`). Кейс із
 * явним `activeModule` бере його, а рідним/чужим його робить порівняння з
 * рідним модулем.
 */
export function planScopeRun(cases: readonly ToolCase[]): ScopePlanItem[] {
  const plan: ScopePlanItem[] = [];
  const foreignTaken = new Map<DashboardModuleId, number>();
  for (const toolCase of cases) {
    const native = nativeModuleOf(toolCase);
    if (toolCase.activeModule) {
      plan.push({
        toolCase,
        screen: toolCase.activeModule,
        kind: native && native !== toolCase.activeModule ? "foreign" : "native",
      });
      continue;
    }
    if (!native) continue;
    plan.push({ toolCase, screen: native, kind: "native" });
    const taken = foreignTaken.get(native) ?? 0;
    if (taken < FOREIGN_PER_MODULE) {
      foreignTaken.set(native, taken + 1);
      const next =
        DASHBOARD_MODULE_IDS[
          (DASHBOARD_MODULE_IDS.indexOf(native) + 1) %
            DASHBOARD_MODULE_IDS.length
        ];
      if (next) plan.push({ toolCase, screen: next, kind: "foreign" });
    }
  }
  return plan;
}

/** Розмір payload-у в байтах (JSON), тим самим кодом, що й прод. */
export function payloadBytes(
  model: string,
  screen: DashboardModuleId | null,
): number {
  return Buffer.byteLength(
    JSON.stringify(buildToolsPayload(model, null, true, screen)),
    "utf8",
  );
}

/** Чи містить відповідь виклик `more_tools` (імʼя з `toolDefs/moreTools.ts`). */
export function wantsMoreTools(
  blocks: ReadonlyArray<{ type?: string; name?: string }>,
): boolean {
  return blocks.some((b) => b.type === "tool_use" && b.name === "more_tools");
}

export interface ScopeResult {
  kind: ScopeKind;
  escalated: boolean;
  /** Вердикт `replayCase` по відповіді (після ескалації, якщо була). */
  correct: boolean;
  /** Вердикт повного реєстру на тому самому кейсі; `null` - базу не міряли. */
  fullCorrect: boolean | null;
  error: boolean;
}

export interface ScopeSummary {
  native: {
    total: number;
    correct: number;
    escalated: number;
    fullCorrect: number;
  };
  foreign: { total: number; correct: number; escalated: number };
  /** Частка ескалацій серед усіх ходів. */
  escalationShare: number;
}

export function summarizeScope(results: readonly ScopeResult[]): ScopeSummary {
  const native = results.filter((r) => r.kind === "native");
  const foreign = results.filter((r) => r.kind === "foreign");
  const escalated = results.filter((r) => r.escalated).length;
  return {
    native: {
      total: native.length,
      correct: native.filter((r) => r.correct).length,
      escalated: native.filter((r) => r.escalated).length,
      fullCorrect: native.filter((r) => r.fullCorrect === true).length,
    },
    foreign: {
      total: foreign.length,
      correct: foreign.filter((r) => r.correct).length,
      escalated: foreign.filter((r) => r.escalated).length,
    },
    escalationShare: results.length === 0 ? 0 : escalated / results.length,
  };
}
