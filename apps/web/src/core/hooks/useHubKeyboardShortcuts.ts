import { useEffect, useRef } from "react";

export type NavChordTarget =
  "hub" | "finyk" | "fizruk" | "routine" | "nutrition";

interface HubKeyboardShortcutsOptions {
  /**
   * Cmd/Ctrl+K. Єдиний власник клавіші (рішення власника 2026-09-16):
   * `RootLayout` сам вирішує, що відкрити — пошук хаба або, з увімкненим
   * `hub_command_palette`, палітру команд. Другого слухача на `Cmd+K` у
   * застосунку більше немає.
   */
  onOpenSearch: () => void;
  onOpenShortcuts: () => void;
  /** Cmd/Ctrl+/ — open AI assistant drawer */
  onOpenAssistant?: () => void;
  /**
   * `true`, коли поточний маршрут — сторінка чату (`/chat`). Cmd/Ctrl+/
   * тоді НЕ відкриває оверлей (другий інстанс `useChatSessions` поверх
   * сторінки = конкурентні LWW-записи сесій), а фокусує поле вводу.
   */
  assistantPageActive?: boolean;
  /**
   * G+<letter> chord navigation.
   * H=hub, F=finyk, Z=fizruk, R=routine, N=nutrition
   */
  onNavigate?: (target: NavChordTarget) => void;
  /**
   * `N` без модифікатора — «створити» в поточному контексті: первинна дія
   * модуля (`MODULE_PRIMARY_ACTION`) або швидке додавання на хабі. Не
   * спрацьовує з полів вводу і як друга клавіша `G`-акорду (`G N` —
   * Nutrition).
   */
  onCreate?: () => void;
  /**
   * Cmd/Ctrl+Z поза полями вводу. Повертає `true`, якщо було що скасувати
   * (тоді браузерний default гаситься), інакше `false` — і клавіша йде
   * далі як звичайний undo браузера. `Cmd+Shift+Z` (redo) сюди не йде.
   */
  onUndo?: () => boolean;
  /**
   * `true` — усі гарячі клавіші вимкнені (жодного `preventDefault`, жодного
   * колбека, `G`-акорд скинуто). `RootLayout` ставить його, поки App Lock не
   * в `idle`: дерево застосунку під замком змонтоване, і без цього гейта
   * Ctrl+K / `?` / Ctrl+/ / `N` відкривали пошук чи діалоги з даними поверх
   * екрана PIN, щойно фокус залишав приховане поле (аудит 2026-10-01,
   * sec-13 / priv-15).
   */
  disabled?: boolean;
}

/** Map the second key of a G-chord to a navigation target. */
const G_CHORD_MAP: Record<string, NavChordTarget> = {
  h: "hub",
  f: "finyk",
  z: "fizruk",
  r: "routine",
  n: "nutrition",
};

/** Timeout (ms) for the G-chord second-key window. */
const CHORD_TIMEOUT_MS = 1000;

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/** Поле вводу `ChatInput` (`core/components/ChatInput.tsx`). */
const CHAT_INPUT_SELECTOR = 'textarea[aria-label="Повідомлення Сержанту"]';

/**
 * Returns the nearest ancestor `<form>` element (or the element itself if it
 * is a form). Used for R6 Cmd+S context-aware save mitigation.
 */
function getNearestForm(target: EventTarget | null): HTMLFormElement | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest("form");
  return el ?? null;
}

export function useHubKeyboardShortcuts({
  onOpenSearch,
  onOpenShortcuts,
  onOpenAssistant,
  assistantPageActive,
  onNavigate,
  onCreate,
  onUndo,
  disabled = false,
}: HubKeyboardShortcutsOptions) {
  // Track whether we are in the G-chord first-key window.
  const gPendingRef = useRef(false);
  const gTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearGPending = () => {
      gPendingRef.current = false;
      if (gTimerRef.current !== null) {
        clearTimeout(gTimerRef.current);
        gTimerRef.current = null;
      }
    };

    const handler = (event: KeyboardEvent) => {
      // ── Замок застосунку (або його перевірка/налаштування): нічого не
      //    робимо й не гасимо подію. Скидаємо `G`-акорд, щоб перший `g`,
      //    натиснутий до блокування, не добіг до `onNavigate` під замком.
      if (disabled) {
        clearGPending();
        return;
      }

      // ── G-chord second-key resolution (runs before editable-target guard
      //    so chord stays responsive when focus happens to be in a non-editable
      //    descendant that triggered the G press). Guard still applies for the
      //    second key itself.
      if (gPendingRef.current) {
        clearGPending();
        // If the second key lands in an editable field, let it through.
        if (!isEditableTarget(event.target)) {
          const target = G_CHORD_MAP[event.key.toLowerCase()];
          if (target && onNavigate) {
            event.preventDefault();
            onNavigate(target);
            return;
          }
        }
        // Fall through — unrecognised second key or editable target.
      }

      // ── Global guard: don't steal keys from inputs/textareas/etc.
      if (isEditableTarget(event.target)) return;

      const mod = event.metaKey || event.ctrlKey;

      // Cmd/Ctrl+K — Hub Search
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenSearch();
        return;
      }

      // Cmd/Ctrl+/ — AI Assistant drawer
      if (mod && event.key === "/") {
        event.preventDefault();
        if (assistantPageActive) {
          document
            .querySelector<HTMLTextAreaElement>(CHAT_INPUT_SELECTOR)
            ?.focus();
          return;
        }
        onOpenAssistant?.();
        return;
      }

      // Cmd/Ctrl+S — context-aware save (R6 mitigation).
      // Only preventDefault when focus is inside a <form> to avoid
      // overriding the browser Save-Page dialog in non-form contexts.
      if (mod && event.key.toLowerCase() === "s") {
        const form = getNearestForm(event.target);
        if (form) {
          event.preventDefault();
          // Dispatch a submit event so any `onSubmit` / `useApiForm`
          // handler fires — mirrors what pressing a submit-type button does.
          form.requestSubmit();
        }
        // No preventDefault and no action outside of a form context.
        return;
      }

      // Cmd/Ctrl+Z — скасувати останню дію з вікном undo (тост «Повернути»).
      // Поза полями вводу браузеру скасовувати нічого, тож default гаситься
      // лише коли ми справді щось скасували. Shift = redo, не наше.
      if (mod && !event.shiftKey && event.key.toLowerCase() === "z") {
        if (onUndo?.()) {
          event.preventDefault();
        }
        return;
      }

      // ? — open shortcuts modal
      if (!mod && event.key === "?") {
        event.preventDefault();
        onOpenShortcuts();
        return;
      }

      // N — «створити» в поточному контексті. Без `altKey`: на macOS
      // Option+N дає мертву клавішу для тильди, її не перехоплюємо.
      if (
        !mod &&
        !event.altKey &&
        event.key.toLowerCase() === "n" &&
        onCreate
      ) {
        event.preventDefault();
        onCreate();
        return;
      }

      // G — first key of chord; open a 1 s window for the second key
      if (!mod && event.key.toLowerCase() === "g" && onNavigate) {
        gPendingRef.current = true;
        gTimerRef.current = setTimeout(clearGPending, CHORD_TIMEOUT_MS);
      }
    };

    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
      clearGPending();
    };
  }, [
    onOpenSearch,
    onOpenShortcuts,
    onOpenAssistant,
    assistantPageActive,
    onNavigate,
    onCreate,
    onUndo,
    disabled,
  ]);
}
