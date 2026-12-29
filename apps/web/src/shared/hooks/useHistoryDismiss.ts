/**
 * Last validated: 2026-09-03
 * Status: Active
 *
 * Makes the browser Back button close an open dialog instead of leaving
 * the route.
 *
 * On Android and in an installed PWA, Back is the primary dismiss gesture.
 * Without this, opening a sheet and pressing Back navigates the user out of
 * the module entirely and loses the half-filled form.
 *
 * Contract: while `open`, one history entry belongs to this dialog.
 *   - `popstate` (Back pressed)      → `onClose()`, entry already consumed
 *   - closed any other way           → we pop our own entry via `history.back()`
 *
 * Multi-step sheets are one level by design (see the beta-input-boundaries
 * spec): Back closes the whole sheet, it does not step back inside it.
 */
import { useEffect, useRef } from "react";

const MARKER = "sergeantDialog";
const documentId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/**
 * Ідентифікатори діалогів лишаються в історії після reload. Префікс
 * документа не дає новому діалогу успадкувати чужий запис.
 */
let instanceCounter = 0;

function readDialogStack(state: unknown): string[] {
  const stack: unknown = (state as Record<string, unknown> | null)?.[MARKER];
  return Array.isArray(stack)
    ? stack.filter((id): id is string => typeof id === "string")
    : [];
}

function activeDialogId(): string | undefined {
  return readDialogStack(window.history.state).at(-1);
}

/**
 * Заплановані, але ще не виконані відкати.
 *
 * AI-DANGER: перевірки «мій запис і досі верхній» самої по собі НЕ досить —
 * вона залежить від того, хто встиг перший. Коли аркуш закривається й тут же
 * відкривається діалог, можливі два порядки: діалог пушить свій запис до того,
 * як спрацює наш таймер (тоді перевірка рятує), або після (тоді перевірка
 * бачить наш власний запис, робить `back()` і збиває щойно відкритий діалог).
 * Локально випадав перший порядок, у CI — другий, і тест падав уже на кроці
 * збереження. Тому будь-який НОВИЙ екземпляр гасить усі заплановані відкати:
 * якщо зверху ліг чужий діалог, наш запис уже не наша справа.
 */
const pendingRollbacks = new Map<string, ReturnType<typeof setTimeout>>();

// Після history.back() таймер уже не скасувати. Дочекаймося POP,
// щоб він не перервав перехід, який ще вантажить модуль.
let returning:
  | {
      id: string;
      afterBack: (attach: () => void) => void;
      schedule: (navigate: () => void) => void;
      cancel: () => void;
    }
  | undefined;

export function navigateAfterDialogBack(navigate: () => void): boolean {
  if (!returning || activeDialogId() !== returning.id) return false;
  returning.schedule(navigate);
  return true;
}

function returnFromDialog(id: string, href: string) {
  returning?.cancel();
  const dialogs: Array<() => void> = [];
  let navigate: (() => void) | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    window.removeEventListener("popstate", finish);
    clearTimeout(expiry);
    if (returning === request) returning = undefined;
  }
  function finish() {
    if (returning !== request) return;
    cancel();
    if (window.location.href !== href) return;
    navigate?.();
    if (window.location.href === href) dialogs.forEach((attach) => attach());
  }
  const request = {
    id,
    cancel,
    afterBack(attach: () => void) {
      dialogs.push(attach);
      expiry ??= setTimeout(finish, 1000);
    },
    schedule(next: () => void) {
      navigate = next;
      // Запис у SQLite може тривати довше за секунду. Відлік очікування
      // починається з тапу по посиланню, коли маршрут уже відомий.
      expiry ??= setTimeout(finish, 1000);
    },
  };
  returning = request;
  window.addEventListener("popstate", finish);
  window.history.back();
}

/** Перехід замінить верхній запис закритого діалогу. Відкладений Back
 * інакше скасує завантаження лінивого маршруту до зміни адреси. */
export function takeDismissedEntryForNavigation(): boolean {
  const id = activeDialogId();
  if (!id) return false;
  const timer = pendingRollbacks.get(id);
  if (timer === undefined) return false;
  clearTimeout(timer);
  pendingRollbacks.delete(id);
  return true;
}

/**
 * Затримка перед відкатом.
 *
 * ⚠️ Інженерний дефолт. Це не косметика й не «на всяк випадок»: React Router 7
 * комітить навігацію через `startTransition`, і на найближчих тактах вона ще
 * НЕ застосована. На 0 мс відкат стабільно випереджав коміт і скасовував
 * перехід («Перейти на Premium» лишав користувача на `/insights`); на 32 мс тест
 * ставав flaky — проходив лише з ретраю. 150 мс дає транзиції завершитись із
 * запасом і лишається невідчутним: натиснути Back швидше людина не встигає.
 */
const ROLLBACK_DEFER_MS = 150;

function cancelPendingRollbacks(): void {
  for (const timer of pendingRollbacks.values()) clearTimeout(timer);
  pendingRollbacks.clear();
}

export function useHistoryDismiss(open: boolean, onClose: () => void): void {
  // Keep the latest callback without re-running the effect — a caller
  // passing an inline arrow would otherwise push a new entry every render.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    if (typeof window === "undefined" || !window.history) return;

    // Запізнілий popstate від попереднього діалогу не має закрити новий.
    let disposed = false;
    let release: (() => void) | undefined;
    const attach = () => {
      if (!disposed) release = attachDialogEntry(() => onCloseRef.current());
    };
    if (returning && activeDialogId() === returning.id)
      returning.afterBack(attach);
    else attach();
    return () => {
      disposed = true;
      release?.();
    };
  }, [open]);
}

function attachDialogEntry(close: () => void) {
  // Новий діалог перебирає верхній запис на себе — усе, що хтось запланував
  // відкотити, більше не актуальне.
  // Повторне відкриття до спливу таймера має замінити запис закритого
  // аркуша. Інакше Back повертає до нього замість батьківського діалогу.
  const replaceDismissed = takeDismissedEntryForNavigation();
  cancelPendingRollbacks();

  let ownsEntry = true;
  const entryId = `${documentId}:${++instanceCounter}`;
  // Адреса на момент push-у: якщо до відкату вона змінилась, застосунок
  // кудись перейшов, і чіпати історію вже не можна.
  const hrefAtPush = window.location.href;
  // Router рахує наступний idx з поточного запису. Втрата idx
  // у діалозі дає NaN під час переходу прямо з пошуку.
  const { idx, ...routeState } =
    (window.history.state as Record<string, unknown> | null) ?? {};
  const previousStack = readDialogStack(routeState);
  if (replaceDismissed) previousStack.pop();
  const state = {
    ...routeState,
    [MARKER]: [...previousStack, entryId],
    ...(typeof idx === "number" && Number.isFinite(idx)
      ? { idx: replaceDismissed ? idx : idx + 1 }
      : {}),
  };
  if (replaceDismissed) window.history.replaceState(state, "");
  else window.history.pushState(state, "");

  const handlePopState = (event: PopStateEvent) => {
    // `popstate` отримують усі відкриті діалоги. Запис призначення містить
    // увесь стос, тож батьківські діалоги лишаються відкритими.
    if (readDialogStack(event.state).includes(entryId)) return;
    // The entry is already gone — don't try to pop it on cleanup.
    ownsEntry = false;
    close();
  };
  window.addEventListener("popstate", handlePopState);

  return () => {
    window.removeEventListener("popstate", handlePopState);
    // Closed via the close button / overlay / Escape — our entry is
    // still on the stack and would make Back a no-op for the user.
    //
    // AI-DANGER: відкат МАЄ бути і відкладеним, і перевіреним на власність.
    // Раніше він робився синхронно й наосліп, і це ламало реальну
    // поверхню: діалог, що відкриває інший діалог у тому ж такті
    // (детальний аркуш звички → «Редагувати»). Аркуш закривався, його
    // `back()` зʼїдав щойно запушений запис НОВОГО діалога, і той
    // закривався сам собою — користувач бачив порожню сторінку замість
    // форми редагування. Ловилось `deep-module-crud.spec.ts`, полагоджено
    // й перевірено локальним прогоном smoke-стека 2026-08-02.
    //
    // Відкладання окремо важливе через React Router 7: він навігує через
    // `startTransition`, тож синхронне втручання в історію може перервати
    // транзицію ще до коміту маршруту (те саме явище описане в
    // `useBrowserLocation`).
    if (!ownsEntry) return;
    // Межа кадру, а не `setTimeout(0)`: React Router 7 комітить навігацію
    // через `startTransition`, і на наступному ж такті вона ЩЕ не
    // застосована — `setTimeout(0)` встигав відкотити її до коміту, і
    // «Перейти на Premium» лишав користувача на тій самій сторінці
    // (`paywall-locale-journeys.spec.ts`). Кадр дає транзиції завершитись.
    const timer = setTimeout(() => {
      pendingRollbacks.delete(entryId);
      // Vitest/jsdom: таймер останнього закриття у тест-файлі може
      // спрацювати вже після teardown середовища, коли глобального
      // `window` не існує — тоді відкат безглуздий (у браузері window
      // є завжди, прод-поведінка не змінюється).
      if (typeof window === "undefined") return;
      // Адреса змінилась — діалог закрився ЧЕРЕЗ навігацію, і його запис
      // уже не верхній у жодному корисному сенсі.
      if (window.location.href !== hrefAtPush) return;
      if (activeDialogId() === entryId) returnFromDialog(entryId, hrefAtPush);
    }, ROLLBACK_DEFER_MS);
    pendingRollbacks.set(entryId, timer);
  };
}
