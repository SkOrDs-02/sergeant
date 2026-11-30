/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type Ref,
  type SetStateAction,
} from "react";
import { Button } from "@shared/components/ui/Button";
import { Input, Textarea } from "@shared/components/ui/Input";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useResetPinchZoomAfterCameraCapture } from "@shared/hooks/useResetPinchZoomOnResume";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import type {
  NutritionNotFoodHint,
  NutritionNotFoodKind,
} from "@sergeant/api-client";
import { pluralUa, type NullableMacros } from "@sergeant/shared";
import type { NutritionPhotoItem } from "@sergeant/api-client";
import { PHOTO_NOTE_MAX_LENGTH } from "../hooks/usePhotoAnalysis";
import {
  MAX_PHOTO_QUESTIONS,
  splitPhotoQuestions,
} from "../lib/photoQuestions";
import { InlineAiStatus } from "./InlineAiStatus";
import { NotFoodNotice } from "./NotFoodNotice";
import { PhotoItemsList } from "./PhotoItemsList";
import { PhotoPrivacyNotice } from "./PhotoPrivacyNotice";

interface PhotoIngredient {
  name?: string;
}

/** Чи є хоч одне число КБЖВ — тільки тоді відсоток впевненості щось означає. */
function hasAnyMacro(result: {
  macros?: Partial<NullableMacros> | null;
}): boolean {
  const m = result.macros;
  if (!m) return false;
  return [m.kcal, m.protein_g, m.fat_g, m.carbs_g].some((v) => v != null);
}

interface PhotoAnalyzeResult {
  /** `false` — сервер сказав, що їжі на фото немає (див. `normalizePhotoResult`). */
  isFood?: boolean;
  /** Що в кадрі замість їжі — задає тон відмови. Див. `NotFoodNotice`. */
  notFoodKind?: NutritionNotFoodKind | null;
  /** Чек чи меню замість їжі (поверх `notFoodKind: "other"`). */
  notFoodHint?: NutritionNotFoodHint;
  dishName?: string | null;
  macros?: Partial<NullableMacros> | null;
  confidence?: number | null;
  ingredients?: PhotoIngredient[];
  /** Позиції кадру; підсумок `macros` вище — їхня сума (ініціатива 0023). */
  items?: NutritionPhotoItem[];
  questions?: string[];
}

interface PhotoAnalyzeCardProps {
  busy?: boolean | undefined;
  analyzePhoto: () => void | Promise<void>;
  fileRef: Ref<HTMLInputElement>;
  onPickPhoto: (file?: File | null) => void | Promise<void>;
  photoPreviewUrl?: string | null | undefined;
  photoResult?: PhotoAnalyzeResult | null | undefined;
  fmtMacro: (v: unknown) => string | number;
  portionGrams: string;
  setPortionGrams: Dispatch<SetStateAction<string>>;
  refinePhoto: () => void | Promise<void>;
  answers: Record<string, string>;
  setAnswers: Dispatch<SetStateAction<Record<string, string>>>;
  /** Вільне зауваження людини — їде в `qna` разом із відповідями. */
  note: string;
  setNote: Dispatch<SetStateAction<string>>;
  onSaveToLog?: (() => void | Promise<void>) | undefined;
  /**
   * Підпис кнопки аналізу, або `null` — сховати її зовсім.
   *
   * AI-CONTEXT: автоаналіз (`PhotoStep`) накриває щасливий шлях, тож
   * кнопка тут — НЕ основний спосіб запустити аналіз, а запасний вихід:
   * retry після помилки й вхід у paywall для Free. Показувати її завжди
   * означало пропонувати дію, яку система вже зробила сама.
   */
  analyzeLabel?: string | null;
  /** `photo.isAnalyzing` — drives the inline status line next to «Аналізувати». */
  analyzing?: boolean | undefined;
  /** `photo.isRefining` — drives the inline status line next to «Перерахувати». */
  refining?: boolean | undefined;
  /** «Скасувати» поруч зі статусом «Аналізую фото…» / «Уточнюю…». */
  onCancelAnalysis?: (() => void) | undefined;
  /** Fired once when the user confirms the privacy notice («Зрозуміло»). */
  onPrivacyAck?: (() => void) | undefined;
  /**
   * Кадр обраний, тариф дозволяє — аналіз стримує ЛИШЕ непідтверджений
   * нотіс. Тоді нотіс називає себе наступним кроком (див. AI-CONTEXT біля
   * `analyzeLabel`: кнопки «Аналізувати» в цьому стані навмисно немає,
   * і без підказки екран виглядав мертвим).
   */
  analysisAwaitingPrivacyAck?: boolean | undefined;
  /** Прибрати позицію зі списку. Відсутній — список лише для читання. */
  onRemoveItem?: ((index: number) => void) | undefined;
  /**
   * Пікер каталогу під кнопкою «Додати позицію».
   *
   * Приходить рендер-функцією, а не хуком пошуку: інакше картка знала б про
   * `useFoodSearch`, і кожен її тест мусив би мокати мережу заради розмітки,
   * яка до пошуку відношення не має. `close` згортає пікер назад у кнопку.
   */
  renderAddItem?: ((close: () => void) => React.ReactNode) | undefined;
}

export function PhotoAnalyzeCard({
  busy,
  analyzePhoto,
  analyzeLabel = "Аналізувати",
  fileRef,
  onPickPhoto,
  photoPreviewUrl,
  photoResult,
  fmtMacro,
  portionGrams,
  setPortionGrams,
  refinePhoto,
  answers,
  setAnswers,
  note,
  setNote,
  onSaveToLog,
  analyzing,
  refining,
  onCancelAnalysis,
  onPrivacyAck,
  analysisAwaitingPrivacyAck,
  onRemoveItem,
  renderAddItem,
}: PhotoAnalyzeCardProps) {
  const armPinchZoomReset = useResetPinchZoomAfterCameraCapture();
  const portionFieldId = useId();
  const questionsSplit = splitPhotoQuestions(
    photoResult?.questions,
    photoResult?.items?.length ?? 0,
    (photoResult?.items ?? []).map((it) => String(it?.name ?? "")),
  );
  // «Ще N» розгорнуто для КОНКРЕТНОГО результату: новий аналіз (інший обʼєкт
  // результату) згортає список сам, без окремого скидання.
  const [expandedFor, setExpandedFor] = useState<unknown>(null);
  const showAllQuestions = expandedFor !== null && expandedFor === photoResult;
  const firstExtraQuestionRef = useRef<HTMLDivElement | null>(null);
  const focusExtraNext = useRef(false);
  useEffect(() => {
    if (!showAllQuestions || !focusExtraNext.current) return;
    focusExtraNext.current = false;
    // Кнопка «Ще N» зникла разом із кліком: фокус на перше показане питання.
    firstExtraQuestionRef.current?.querySelector("input")?.focus();
  }, [showAllQuestions]);
  const visibleQuestions = showAllQuestions
    ? questionsSplit.otherQuestions
    : questionsSplit.otherQuestions.slice(0, MAX_PHOTO_QUESTIONS);
  const hiddenQuestionsCount =
    questionsSplit.otherQuestions.length - visibleQuestions.length;
  const morePluralText = pluralUa(
    hiddenQuestionsCount,
    messages.nutrition.photoMoreQuestions,
  ).replace("{count}", String(hiddenQuestionsCount));
  return (
    // Раніше — самостійна картка на сторінці «Огляд»; тепер живе кроком
    // усередині AddMealSheet, тож без власного Card-хрому: панель і
    // паддінги дає sheet. Заголовка тут навмисно НЕМА (main лагодив той
    // самий дубль ще під <details>-обгортку): назву «Аналіз фото страви»
    // несе title самої шторки, картці лишається тільки підпис.
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="text-style-caption text-muted">
            ШІ визначить КБЖВ і запропонує уточнення
          </div>
        </div>
        {analyzeLabel !== null && (
          <Button
            type="button"
            size="sm"
            onClick={analyzePhoto}
            disabled={busy}
            className="shrink-0"
          >
            {busy ? "…" : analyzeLabel}
          </Button>
        )}
      </div>

      {analyzing && (
        <InlineAiStatus text="Аналізую фото…" onCancel={onCancelAnalysis} />
      )}

      <PhotoPrivacyNotice
        onAck={onPrivacyAck}
        blockingAnalysis={analysisAwaitingPrivacyAck}
      />

      {/* Drop-zone */}
      <label
        className={cn(
          "block w-full rounded-lg border border-border-strong cursor-pointer transition-colors",
          photoPreviewUrl ? "bg-panel" : "bg-panel hover:bg-line/40",
        )}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          // Озброюємо скидання масштабу рівно тут: iOS вміє повернутися з
          // нативної шторки камери зі застряглим pinch-zoom, і тоді
          // інтерфейс «їде». Поза цим сценарієм масштаб не чіпаємо.
          onClick={armPinchZoomReset}
          onChange={(e) => onPickPhoto(e.target.files?.[0])}
          className="sr-only"
          aria-label="Обрати фото страви"
          disabled={busy}
        />
        {photoPreviewUrl ? (
          <div className="relative">
            <img
              src={photoPreviewUrl}
              alt="Обране фото"
              loading="lazy"
              decoding="async"
              width="600"
              height="280"
              className="block w-full max-w-full max-h-[280px] object-cover rounded-panel"
            />
            <span className="absolute bottom-3 right-3 rounded-lg bg-panel px-3 py-2 text-style-caption text-text">
              Замінити фото
            </span>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-8 gap-2 text-muted">
            <span className="text-style-label">Натисни щоб обрати фото</span>
            <span className="text-style-caption">
              jpg / png / heic · до 4 МБ
            </span>
          </div>
        )}
      </label>

      {photoPreviewUrl ? (
        <button
          type="button"
          onClick={() => void onPickPhoto(null)}
          disabled={busy}
          className="mt-2 min-h-11 px-3 rounded-lg text-style-caption text-danger-strong hover:underline disabled:opacity-50 focus-ring"
        >
          Прибрати фото
        </button>
      ) : null}

      {photoResult && photoResult.isFood === false && (
        <NotFoodNotice
          dishName={photoResult.dishName}
          kind={photoResult.notFoodKind}
          hint={photoResult.notFoodHint}
        />
      )}

      {photoResult && photoResult.isFood !== false && (
        // `grid-cols-1` = `minmax(0, 1fr)`: без нього неявна колонка
        // grid-у має мінімум min-content, а назва позиції з `truncate`
        // (`white-space: nowrap`) робить min-content рівним усій назві. Після
        // перерахунку з довгою назвою («Запечена курка з квасолею, грибами
        // та овочами») колонка розпирала аркуш убік, і він їхав горизонтально
        // (фідбек власника 2026-11-19).
        <div className="mt-4 grid grid-cols-1 gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-style-body font-semibold text-text">
                {photoResult.dishName || "Страва"}
              </div>
              {/* Підпис навмисно довший за «Впевненість»: це впевненість у
                  ТОМУ, ЩО НА ФОТО, а не в калоріях поруч. Коли чисел немає
                  взагалі, відсоток нічого не означає — ховаємо. */}
              {photoResult.confidence != null && hasAnyMacro(photoResult) && (
                <div className="text-style-caption text-muted mt-0.5">
                  Впевненість у розпізнаванні:{" "}
                  {Math.round(photoResult.confidence * 100)}%
                </div>
              )}
            </div>
          </div>

          {/* КБЖВ рядком на hairline, без плиток */}
          <div className="grid grid-cols-4 gap-2 border-y border-line py-2">
            {[
              { label: "Ккал", value: fmtMacro(photoResult.macros?.kcal) },
              {
                label: "Білки",
                value: `${fmtMacro(photoResult.macros?.protein_g)} г`,
              },
              {
                label: "Жири",
                value: `${fmtMacro(photoResult.macros?.fat_g)} г`,
              },
              {
                label: "Вугл",
                value: `${fmtMacro(photoResult.macros?.carbs_g)} г`,
              },
            ].map((m) => (
              <div key={m.label} className="min-w-0 px-2 text-center">
                <SectionHeading
                  as="div"
                  size="xs"
                  className="leading-none mb-1"
                >
                  {m.label}
                </SectionHeading>
                <div className="text-style-body font-semibold tabular-nums text-text leading-none truncate">
                  {m.value}
                </div>
              </div>
            ))}
          </div>

          <PhotoItemsList
            items={photoResult.items ?? []}
            fmtMacro={fmtMacro}
            onRemoveItem={onRemoveItem}
            renderAddItem={renderAddItem}
            busy={busy}
          />

          {onSaveToLog && (
            /* AI-CONTEXT: тестер 2026-08-13 «ледь не пропустила цей пункт» —
               збереження було outline-кнопкою, а «Перерахувати» нижче —
               залитою. Тобто найважливіша дія картки виглядала слабшою за
               допоміжну. У зоні результату тепер рівно одна залита кнопка, і
               це вона; «Перерахувати» знижено до secondary (залите
               «Аналізувати» лишається в хедері — інша зона, інший момент).
               Підпис під нею потрібен
               окремо: з самої картки не видно, що без кліку аналіз нікуди
               не дінеться. */
            <div className="grid grid-cols-1 gap-1.5">
              <Button
                type="button"
                size="lg"
                onClick={onSaveToLog}
                disabled={busy}
                className="w-full"
              >
                Зберегти в журнал
              </Button>
              {/* AI-NOTE: підказка під кнопкою: класичний випадок, який
                  правило дозволяє лишити в caption, вона супроводжує контрол,
                  а не читається окремо. З OD-27 Х-2 (а) кнопка пише одразу,
                  тож підпис каже, КУДИ ляже запис і де його змінити. */}
              <p className="text-style-caption text-muted text-center">
                {messages.nutrition.repeat.photoSaveHint}
              </p>
            </div>
          )}

          {Array.isArray(photoResult.ingredients) &&
            photoResult.ingredients.length > 0 && (
              <div className="text-style-caption text-muted">
                <span className="font-semibold text-text">Інгредієнти: </span>
                {photoResult.ingredients
                  .map((x: PhotoIngredient) => x.name)
                  .filter(Boolean)
                  .join(", ")}
              </div>
            )}

          {/* AI-CONTEXT: блок навмисно НЕ гейтиться на `questions.length > 0`.
              Питання ставить модель — і саме тоді, коли вона впевнена, вона
              не питає нічого. Тестова група 2026-08-12: розпізнало 2 страви
              з 3, питань — жодного, тож канал «сказати своїми словами» був
              недосяжний рівно в тому випадку, заради якого потрібен. Порція
              і вільне зауваження доступні завжди; питання — коли є. */}
          <div className="border-t border-line pt-3 grid grid-cols-1 gap-3">
            <SectionHeading as="div" size="md">
              Уточнення
            </SectionHeading>

            {/* Порцію питаємо один раз (рішення власника 2026-11-19): якщо
                модель спитала вагу страви, її питання підписує це числове
                поле замість окремого текстового — див. `photoQuestions.ts`. */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor={portionFieldId}
                  className="block text-style-caption text-muted mb-1"
                >
                  {questionsSplit.portionQuestion ?? "Порція (г), якщо знаєш"}
                </label>
                <Input
                  id={portionFieldId}
                  value={portionGrams}
                  onChange={(e) => setPortionGrams(e.target.value)}
                  inputMode="decimal"
                  placeholder="Грами"
                  disabled={busy}
                />
              </div>
            </div>

            {visibleQuestions.map((q, qi) => (
              <div
                key={q}
                ref={
                  qi === MAX_PHOTO_QUESTIONS ? firstExtraQuestionRef : undefined
                }
              >
                <div className="text-style-caption text-muted mb-1">{q}</div>
                <Input
                  value={answers[q] || ""}
                  onChange={(e) =>
                    setAnswers((a) => ({ ...a, [q]: e.target.value }))
                  }
                  placeholder="Твоя відповідь"
                  disabled={busy}
                />
              </div>
            ))}

            {hiddenQuestionsCount > 0 && (
              <Button
                type="button"
                variant="text"
                size="sm"
                className="self-start"
                onClick={() => {
                  focusExtraNext.current = true;
                  setExpandedFor(photoResult ?? null);
                }}
              >
                {morePluralText}
              </Button>
            )}

            <div>
              <div className="text-style-caption text-muted mb-1">
                Що виправити
              </div>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                maxLength={PHOTO_NOTE_MAX_LENGTH}
                aria-label="Що виправити"
                placeholder="Виправлення"
                disabled={busy}
              />
            </div>

            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={refinePhoto}
              disabled={busy}
              className="w-full"
            >
              Перерахувати з урахуванням уточнень
            </Button>
            {/* AI-NOTE: дисклеймер під контролом, кегль навмисно дрібний,
                щоб не сперечатися вагою з самою кнопкою.
                Чесність про ціну кнопки: перерахунок — це новий прогін
                моделі по всьому кадру, а не точкова правка. Те, що вона
                вгадала правильно, теж може змінитись. */}
            {/* AI-NOTE: підказка під контролом (див. коментар вище про
                ціну кнопки) — caption тут навмисний. */}
            <p className="text-style-caption text-muted">
              Перерахунок оновлює весь результат, а не лише те, що ти згадаєш,
              уже правильні страви теж можуть змінитися.
            </p>
            {refining && (
              <InlineAiStatus
                text="Уточнюю порцію та перераховую…"
                onCancel={onCancelAnalysis}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
