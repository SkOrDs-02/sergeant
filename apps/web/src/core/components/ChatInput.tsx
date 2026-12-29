import { cn } from "@shared/lib/ui/cn";
import { fieldFocus } from "@shared/components/ui/Input";
import { Tooltip } from "@shared/components/ui/Tooltip";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { isIOS } from "@shared/lib/platform/iosStandalone";
import { isVoiceInputEnabled } from "@shared/components/ui/voice/resolveVoiceProvider";
import { stopReplySpeech, unlockReplySpeech } from "../lib/hubChatCloudSpeech";
import { VoiceLevelBars } from "@shared/components/ui/voice/VoiceLevelBars";
import {
  voicePhase,
  voiceStatusText,
} from "@shared/components/ui/voice/voiceStatusText";
import { useSpeech } from "../hooks/useSpeech";
import { isVoiceReplyTtsEnabled } from "../hub/chat/chatSendText";
import { hubChatAttachmentsMessages } from "@shared/i18n/uk.hubChatAttachments";
import {
  useRef,
  useLayoutEffect,
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

const ATTACH_LABEL = hubChatAttachmentsMessages.attach;

interface ChatInputProps {
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  loading: boolean;
  online: boolean;
  speaking: boolean;
  setSpeaking: Dispatch<SetStateAction<boolean>>;
  onSend: () => void;
  onHelp: () => void;
  sendRef: MutableRefObject<
    ((text?: string, fromVoice?: boolean) => void) | null
  >;
  /**
   * Опційний callback ref для фокусу інпуту зовні (наприклад, після
   * prefill з ChatQuickActions). HubChat привʼязує сюди функцію, яка
   * потім викликає `.focus()`.
   */
  focusInputRef?: MutableRefObject<(() => void) | null>;
  /** Скріпка вкладень; без обробника кнопки немає. */
  onAttach?: (() => void) | undefined;
  /** Є вибрані файли: надіслати можна й без тексту. */
  hasAttachments?: boolean | undefined;
}

export function ChatInput({
  input,
  setInput,
  loading,
  online,
  speaking,
  setSpeaking,
  onSend,
  onHelp,
  sendRef,
  focusInputRef,
  onAttach,
  hasAttachments = false,
}: ChatInputProps) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const multiline = input.includes("\n");
  // Підставлений звіт відкриваємо з дати. Під час редагування не чіпаємо
  // курсор і прокрутку, навіть коли додається новий абзац.
  const previous = useRef("");
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (el && multiline && !previous.current && input.length > 1) {
      el.setSelectionRange(0, 0);
      el.scrollTop = 0;
    }
    previous.current = input;
  }, [input, multiline]);

  // Експозимо зовні лише метод `focus` — без разкривання самого DOM
  // вузла. Це дозволяє ChatQuickActions викликати focus() після
  // prefill, але не відкриває ChatInput для випадкового вживання.
  useEffect(() => {
    if (!focusInputRef) return;
    focusInputRef.current = () => inputRef.current?.focus();
    return () => {
      focusInputRef.current = null;
    };
  }, [focusInputRef]);

  // Автофокус лише на пристроях з «точним» вказівником — без спливаючої
  // клавіатури на телефонах (Web Interface Guidelines).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      return;
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 100);
    return () => clearTimeout(id);
  }, []);

  const [voiceError, setVoiceError] = useState<string | null>(null);
  const handleVoiceResult = useCallback(
    (text: string) => {
      if (text.trim()) {
        sendRef.current?.(text.trim(), true);
      }
    },
    [sendRef],
  );
  const {
    starting,
    listening,
    uploading,
    autoStop,
    level,
    toggle: rawToggleMic,
    supported: rawSpeechSupported,
  } = useSpeech(handleVoiceResult, setVoiceError);

  // Той самий kill-switch, що ховає `VoiceMicButton` у чотирьох модулях
  // (`voice/resolveVoiceProvider.ts#isVoiceInputEnabled`). Чат — ДРУГА
  // голосова поверхня: він не використовує `VoiceMicButton`, а тримає
  // власну кнопку нижче (розпізнавання спільне, через `useSpeech`). Без цього рядка
  // «прибрали голос із продукту» було б неправдою рівно в одному місці —
  // і саме в тому, де мікрофон бачить найбільше людей.
  const speechSupported = rawSpeechSupported && isVoiceInputEnabled();

  const voiceStatus = voiceStatusText(
    voicePhase({ starting, listening, uploading }),
    autoStop,
  );

  const micLabel = listening
    ? "Зупинити запис"
    : uploading
      ? "Розпізнаю…"
      : starting
        ? "Скасувати запис"
        : "Голосовий ввід";

  const toggleMic = useCallback(() => {
    setVoiceError(null);
    // AI-DANGER: `unlockTTS()` не можна кликати перед стартом запису. Він
    // програє порожню репліку через `speechSynthesis`, а на iPhone це
    // перемикає аудіосесію на відтворення саме тоді, коли `getUserMedia`
    // вмикає мікрофон. Чат був єдиною голосовою поверхнею з цим викликом
    // і єдиною, де на живому iPhone запис не розпізнавався і не
    // зупинявся (2026-12-14). На iPhone розблоковуємо озвучення на тапі
    // зупинки; коли запис завершився сам, відповідь може лишитись без
    // голосу.
    // Без увімкненої озвучки відповідей розблоковувати нічого.
    if (isVoiceReplyTtsEnabled() && (listening || !isIOS())) {
      unlockReplySpeech();
    }
    rawToggleMic();
  }, [listening, rawToggleMic]);

  // Розміри тут свідомо в px, а не в rem. Кнопки — іконки фіксованого
  // розміру з 44px floor, а rem-утиліти (`w-11`) при 200% кореневого
  // тексту роздували кожну до 88px. Разом із нативною мінімальною шириною
  // поля (~20 символів, теж росте з текстом) рядок переповнювався, і
  // «Надіслати» опинялась за правим краєм екрана (bv-chat-large-text).
  // `min-w-0` на полі знімає його нативний мінімум: дефіцит забирає поле,
  // а не кнопки.
  return (
    <div className="shrink-0">
      {voiceError ? (
        <p
          role="status"
          className="px-4 pt-2 text-style-caption text-danger-strong dark:text-danger"
        >
          {voiceError}
        </p>
      ) : voiceStatus ? (
        <p
          role="status"
          className="px-4 pt-2 flex items-center gap-2 text-style-caption text-muted"
        >
          {listening ? <VoiceLevelBars level={level} /> : null}
          {voiceStatus}
        </p>
      ) : null}
      <div
        className={cn(
          "flex items-end gap-2 px-4 pt-2 pb-4",
          multiline && "flex-wrap",
        )}
      >
        <Tooltip content="Список команд (/help)" placement="top-center">
          <button
            type="button"
            onClick={onHelp}
            className="size-[44px] rounded-lg flex items-center justify-center shrink-0 transition-[background-color,border-color,color,opacity] border bg-panel border-line text-muted hover:text-text hover:border-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
            aria-label="Команди: показати довідку"
            title="Команди"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              focusable="false"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </button>
        </Tooltip>
        {onAttach && (
          <button
            type="button"
            onClick={onAttach}
            disabled={loading || !online}
            className="size-[44px] rounded-lg flex items-center justify-center shrink-0 transition-[background-color,border-color,color,opacity] border bg-panel border-line text-muted hover:text-text hover:border-muted disabled:opacity-40 focus-ring"
            aria-label={ATTACH_LABEL}
            title={ATTACH_LABEL}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              focusable="false"
            >
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
        )}
        <textarea
          rows={multiline ? 5 : 1}
          ref={inputRef}
          className={cn(
            "min-w-0 min-h-[44px] max-h-[min(30dvh,calc(5lh+1.5rem+2px))] resize-none bg-panel border border-control rounded-lg px-4 py-3 text-style-body text-text placeholder:text-subtle outline-none disabled:opacity-50",
            multiline ? "order-first basis-full" : "flex-1",
            fieldFocus(false),
          )}
          placeholder={
            online ? "Напиши Сержанту" : "Немає зʼєднання, Сержант офлайн"
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key !== "Enter" ||
              e.shiftKey ||
              e.nativeEvent.isComposing ||
              !online
            )
              return;
            // preventDefault обов'язковий: onSend() може синхронно відкрити
            // діалог (пейвол при вичерпаному ліміті), пастка фокуса перенесе
            // фокус на кнопку всередині, і keypress того самого Enter її
            // натисне — діалог закриється, не встигнувши показатись.
            e.preventDefault();
            onSend();
          }}
          disabled={!online}
          aria-label="Повідомлення Сержанту"
        />
        {speaking ? (
          <button
            type="button"
            onClick={() => {
              stopReplySpeech();
              setSpeaking(false);
            }}
            className="size-[44px] rounded-lg flex items-center justify-center shrink-0 transition-[background-color,border-color,color,opacity] border bg-warning/15 border-warning text-warning-strong dark:text-warning motion-safe:animate-pulse focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
            title="Зупинити озвучення"
            aria-label="Зупинити озвучення"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="currentColor"
              stroke="none"
              aria-hidden
              focusable="false"
            >
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          </button>
        ) : speechSupported ? (
          <button
            type="button"
            onClick={toggleMic}
            // Поки Сержант відповідає, новий запис не починаємо: надіслане
            // голосом скасувало б відповідь, що ще йде («Запит скасовано»).
            disabled={uploading || (loading && !listening && !starting)}
            className={cn(
              "size-[44px] rounded-lg flex items-center justify-center shrink-0 transition-[background-color,border-color,color,opacity] border focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-panel",
              listening
                ? "bg-danger-strong text-white border-danger-strong motion-safe:animate-pulse"
                : "bg-panel border-line text-muted hover:text-text hover:border-muted",
              (uploading || starting) && "opacity-40 motion-safe:animate-pulse",
              loading && !listening && !starting && "opacity-40",
            )}
            title={micLabel}
            aria-label={micLabel}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill={listening ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              focusable="false"
            >
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          </button>
        ) : null}
        <button
          type="button"
          // Кнопку тапають з відкритою клавіатурою: без цього `mousedown`
          // гасив фокус поля, аркуш чату падав на висоту клавіатури до
          // `mouseup`, і перший тап губився (`keepFieldFocus.ts`).
          {...keepFieldFocusProps}
          onClick={onSend}
          disabled={loading || (!input.trim() && !hasAttachments) || !online}
          className={cn(
            "size-[44px] rounded-lg bg-primary text-bg flex items-center justify-center shrink-0 hover:brightness-110 transition-[filter,opacity] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-panel",
            multiline && "ml-auto",
          )}
          aria-label={online ? "Надіслати" : "Надсилання недоступне офлайн"}
          title={online ? "Надіслати" : "Немає інтернету, Сержант офлайн"}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            focusable="false"
          >
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
