/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useMutation } from "@tanstack/react-query";
import {
  nutritionApi,
  type NutritionPhotoItem,
  type NutritionPhotoResult,
} from "@shared/api";
import { sumMacrosNullable } from "@sergeant/shared";
import {
  compressImageFile,
  IMAGE_NOT_UPLOAD_READY_COPY,
  isUploadReadyImageType,
} from "@shared/lib/media/compressImage";
import { fileToBase64 } from "../lib/fileToBase64";
import { formatNutritionError } from "../lib/nutritionErrors";
import { failedCopy } from "@shared/i18n/failedCopy";
import { isQuotaError } from "../../../core/billing/quotaError";
import { splitPhotoQuestions } from "../lib/photoQuestions";
import { isAbortError, useAiRequestSlot } from "./useAiRequestSlot";

export interface PhotoAnalysisPayload {
  image_base64: string;
  mime_type: string;
  locale: string;
}

/**
 * Підпис, під яким вільне зауваження людини їде в `qna` разом із
 * відповідями на питання моделі.
 *
 * AI-CONTEXT: сервер приймає `qna` як довільні пари `{question, answer}`
 * (`RefinePhotoSchema`, до 8 пар, по 500 символів) і вкладає їх у промпт
 * як є — тож окремого поля в контракті цьому каналу не треба. Підпис має
 * читатись у промпті сам по собі: модель бачить рядок без нашого UI.
 *
 * Звідки взялось: тестова група 2026-08-12 — розпізнало 2 страви з 3, і
 * жодне з питань моделі не питало про третю. Питання ставить модель, а
 * знає, що саме не так, людина.
 */
export const PHOTO_NOTE_QUESTION = "Вільне зауваження користувача";

/** Ліміт `qna[].answer` у `RefinePhotoSchema` — тримаємо ввід у межах контракту. */
export const PHOTO_NOTE_MAX_LENGTH = 500;

export interface UsePhotoAnalysisParams {
  setBusy: Dispatch<SetStateAction<boolean>>;
  setErr: Dispatch<SetStateAction<string>>;
  setStatusText: Dispatch<SetStateAction<string>>;
  /** 429 `AI_PHOTO_QUOTA`: тижневі фото Free вичерпано, час на пейвол. */
  onQuotaExceeded?: () => void;
}

export interface UsePhotoAnalysisResult {
  fileRef: React.RefObject<HTMLInputElement | null>;
  photoPreviewUrl: string;
  photoResult: NutritionPhotoResult | null;
  lastPhotoPayload: PhotoAnalysisPayload | null;
  answers: Record<string, string>;
  setAnswers: Dispatch<SetStateAction<Record<string, string>>>;
  /** Вільне зауваження — їде в `qna` під `PHOTO_NOTE_QUESTION`. */
  note: string;
  setNote: Dispatch<SetStateAction<string>>;
  portionGrams: string;
  setPortionGrams: Dispatch<SetStateAction<string>>;
  onPickPhoto: (file: File | null | undefined) => Promise<void>;
  analyzePhoto: () => void;
  refinePhoto: () => void;
  /** Прибрати позицію з результату; підсумок перераховується тут же. */
  removePhotoItem: (index: number) => void;
  /** Додати позицію з каталогу; підсумок перераховується тут же. */
  addPhotoItem: (item: NutritionPhotoItem) => void;
  /** Живий аналіз, не скасований — drives the in-card status line. */
  isAnalyzing: boolean;
  /** Живе уточнення, не скасоване — drives the in-card status line. */
  isRefining: boolean;
  /**
   * Скасувати поточний аналіз/уточнення. Мережевий запит обривається
   * (`AbortController`), а відповідь, що встигла, ігнорується: без помилки
   * й без зміни вже наявного результату.
   */
  cancel: () => void;
}

export function usePhotoAnalysis({
  setBusy,
  setErr,
  setStatusText,
  onQuotaExceeded,
}: UsePhotoAnalysisParams): UsePhotoAnalysisResult {
  const fileRef = useRef<HTMLInputElement | null>(null);
  /** Стиснута копія обраного фото (`compressImageFile`) — analyze бере її
   * замість оригіналу з input-а. Скидається на КОЖЕН новий вибір ДО
   * валідації, щоб стара стиснута копія не пережила заміну файлу. */
  const compressedFileRef = useRef<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState("");
  const [photoResult, setPhotoResult] = useState<NutritionPhotoResult | null>(
    null,
  );
  const [lastPhotoPayload, setLastPhotoPayload] =
    useState<PhotoAnalysisPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [portionGrams, setPortionGrams] = useState("");
  /** Який запит живий зараз; `null` після завершення чи скасування. */
  const [pending, setPending] = useState<"analyze" | "refine" | null>(null);
  /** Токен послідовності виборів: пізнє стиснення старого файлу не
   * має перезаписати новіший вибір. */
  const pickSeq = useRef(0);
  const slot = useAiRequestSlot("photo", (isBusy) => {
    setBusy(isBusy);
    if (!isBusy) setStatusText("");
  });

  const [prevPhotoResult, setPrevPhotoResult] =
    useState<NutritionPhotoResult | null>(null);
  if (
    photoResult !== prevPhotoResult &&
    photoResult &&
    Array.isArray(photoResult.questions)
  ) {
    setPrevPhotoResult(photoResult);
    setAnswers((cur) => {
      const next = { ...cur };
      photoResult.questions.slice(0, 6).forEach((q) => {
        if (next[q] == null) next[q] = "";
      });
      return next;
    });
    seedPortionGrams(photoResult);
  } else if (photoResult !== prevPhotoResult) {
    setPrevPhotoResult(photoResult);
    seedPortionGrams(photoResult);
  }

  /**
   * Підставити вагу, яку модель уже прочитала, у поле «Порція (г)».
   *
   * WHY. На фото цінника вага написана просто в кадрі ("Вага (кг) 0,314"), і
   * модель кладе її в `portion.gramsApprox` — а поле лишалось порожнім із
   * плейсхолдером «Грами», бо `analyzeMutation.onMutate` гасить його на
   * кожен новий аналіз. Людина бачила, що «грами не зчитались», і вводила
   * вручну те, що застосунок уже знав.
   *
   * Тільки коли поле порожнє: щойно людина ввела свою вагу, вона головніша
   * за оцінку моделі — інакше `refine` затирав би власний ввід користувача
   * значенням, яке сам же і повернув.
   */
  function seedPortionGrams(next: NutritionPhotoResult | null): void {
    const grams = next?.portion?.gramsApprox;
    if (typeof grams !== "number" || !Number.isFinite(grams) || grams <= 0) {
      return;
    }
    setPortionGrams((cur) => (cur.trim() ? cur : String(Math.round(grams))));
  }

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) {
        try {
          URL.revokeObjectURL(photoPreviewUrl);
        } catch {
          /* ignore */
        }
      }
    };
  }, [photoPreviewUrl]);

  /** Скинути обраний кадр: прев'ю, input і стиснуту копію. Без цього після
   * відхиленого файлу лишався кадр попереднього вибору, а «Спробувати ще
   * раз» знову слав би відхилений. */
  const clearPicked = () => {
    compressedFileRef.current = null;
    if (photoPreviewUrl) {
      try {
        URL.revokeObjectURL(photoPreviewUrl);
      } catch {
        /* ignore */
      }
    }
    setPhotoPreviewUrl("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const onPickPhoto = async (file: File | null | undefined) => {
    const seq = ++pickSeq.current;
    setErr("");
    setPhotoResult(null);
    compressedFileRef.current = null;
    if (!file) {
      clearPicked();
      return;
    }
    if (!/^image\//.test(file.type || "")) {
      clearPicked();
      setErr("Обери файл зображення (jpg/png/heic).");
      return;
    }
    // Стиснення ДО перевірки розміру: телефонні 4–6 МБ фото після
    // canvas-downscale проходять ліміт самі; `null` = лишай оригінал
    // (skip або декодер не впорався) — тоді спрацює гейт нижче, як і до
    // появи стиснення.
    const compressed = await compressImageFile(file).catch(() => null);
    // Користувач вибрав інший файл, поки це стискалось, — цей результат
    // застарів і не має перезаписати новіший.
    if (seq !== pickSeq.current) return;
    compressedFileRef.current = compressed;
    const effective = compressed ?? file;
    // HEIC, який браузер не перекодував, несе GPS у метаданих: далі не йде.
    if (!isUploadReadyImageType(effective.type)) {
      clearPicked();
      setErr(IMAGE_NOT_UPLOAD_READY_COPY);
      return;
    }
    if (effective.size > 4.5 * 1024 * 1024) {
      clearPicked();
      setErr(
        "Фото завелике для швидкого аналізу. Обріж або стисни (≈ до 4 МБ).",
      );
      return;
    }
    try {
      if (photoPreviewUrl) {
        try {
          URL.revokeObjectURL(photoPreviewUrl);
        } catch {
          /* ignore */
        }
      }
      const url = URL.createObjectURL(effective);
      setPhotoPreviewUrl(url);
    } catch {
      /* ignore */
    }
  };

  // ─── Analyze photo ──────────────────────────────────────────────────────
  const analyzeMutation = useMutation({
    mutationFn: async () => {
      const original = fileRef.current?.files?.[0];
      if (!original) throw new Error("Спочатку обери фото.");
      const signal = slot.signal();
      // Стиснута копія з onPickPhoto; оригінал — лише fallback (напр.
      // декодер не впорався і compressImageFile віддав null).
      const file = compressedFileRef.current ?? original;
      const b64 = await fileToBase64(file);
      const payload: PhotoAnalysisPayload = {
        image_base64: b64,
        mime_type: file.type || "image/jpeg",
        locale: "uk-UA",
      };
      setLastPhotoPayload(payload);
      return nutritionApi.analyzePhoto(
        payload,
        signal ? { signal } : undefined,
      );
    },
    onMutate: () => {
      const token = slot.begin();
      setPending("analyze");
      setErr("");
      setStatusText("Аналізую фото…");
      return { token };
    },
    onSuccess: (data, _vars, ctx) => {
      if (!slot.isCurrent(ctx?.token)) return;
      // Скидання контексту — лише після успішної відповіді: «Скасувати»
      // чи збій не мають стирати попередній результат.
      setAnswers({});
      // Новий кадр — новий контекст: зауваження до попередньої страви
      // поїхало б у промпт мовчки і зіпсувало б розбір цієї.
      setNote("");
      setPortionGrams("");
      setPhotoResult(data?.result || null);
    },
    onError: (err, _vars, ctx) => {
      if (!slot.isCurrent(ctx?.token)) return;
      if (isAbortError(err)) return;
      if (isQuotaError(err, "AI_PHOTO_QUOTA")) onQuotaExceeded?.();
      setErr(formatNutritionError(err, failedCopy("оцінити фото")));
    },
    onSettled: (_data, _err, _vars, ctx) => {
      if (slot.isCurrent(ctx?.token)) setPending(null);
      slot.release(ctx?.token);
    },
  });

  // `mutate` у TanStack Query v5 стабільний (useCallback по observer), на
  // відміну від самого обʼєкта `useMutation`, що новий щорендера. Залежимо
  // від `mutate`, тож `analyzePhoto` має стабільну ідентичність — на це
  // спираються effect-deps у PhotoStep.
  const { mutate: analyze } = analyzeMutation;
  const analyzePhoto = useCallback(() => analyze(), [analyze]);

  // ─── Refine photo ───────────────────────────────────────────────────────
  const refineMutation = useMutation({
    mutationFn: () => {
      if (!lastPhotoPayload)
        throw new Error("Немає вихідного фото. Спочатку зроби аналіз.");
      const signal = slot.signal();
      // Той самий розклад, що бачить картка: питання моделі про вагу страви
      // підписує поле порції, а не живе окремим полем (`photoQuestions.ts`).
      const { portionQuestion, otherQuestions } = splitPhotoQuestions(
        photoResult?.questions,
        photoResult?.items?.length ?? 0,
        (photoResult?.items ?? []).map((it) => String(it?.name ?? "")),
      );
      const grams = Number(String(portionGrams).replace(",", "."));
      const portionKnown = Number.isFinite(grams) && grams > 0;
      const answered = otherQuestions
        .map((q) => ({ question: q, answer: String(answers[q] || "").trim() }))
        .filter((x) => x.answer);
      // Відповідь у полі порції закриває й власне питання моделі про вагу:
      // числом вона вже їде в `portion_grams`, а парою в `qna` модель бачить,
      // що її питання не лишилось без відповіді.
      if (portionQuestion && portionKnown) {
        answered.unshift({ question: portionQuestion, answer: `${grams} г` });
      }
      // Зауваження стоїть ПЕРШИМ: `qna` ріжеться до 8 пар на сервері, і
      // якщо модель колись поставить більше питань, першою випаде не та
      // репліка, яку людина написала своїми словами.
      const freeNote = note.trim().slice(0, PHOTO_NOTE_MAX_LENGTH);
      const qna = freeNote
        ? [{ question: PHOTO_NOTE_QUESTION, answer: freeNote }, ...answered]
        : answered;
      return nutritionApi.refinePhoto(
        {
          ...lastPhotoPayload,
          prior_result: photoResult,
          portion_grams: portionKnown ? grams : null,
          qna,
          locale: "uk-UA",
        },
        signal ? { signal } : undefined,
      );
    },
    onMutate: () => {
      const token = slot.begin();
      setPending("refine");
      setErr("");
      setStatusText("Уточнюю порцію та перераховую…");
      return { token };
    },
    onSuccess: (data, _vars, ctx) => {
      if (!slot.isCurrent(ctx?.token)) return;
      setPhotoResult(data?.result || null);
    },
    onError: (err, _vars, ctx) => {
      if (!slot.isCurrent(ctx?.token)) return;
      if (isAbortError(err)) return;
      // Refine кадру, якого сервер не аналізував цьому користувачу за 24 год,
      // списує те саме тижневе відро фото, що й analyze (ADR-0100), тож і
      // вичерпання відра тут веде на той самий пейвол.
      if (isQuotaError(err, "AI_PHOTO_QUOTA")) onQuotaExceeded?.();
      setErr(formatNutritionError(err, failedCopy("уточнити оцінку")));
    },
    onSettled: (_data, _err, _vars, ctx) => {
      if (slot.isCurrent(ctx?.token)) setPending(null);
      slot.release(ctx?.token);
    },
  });

  const cancel = useCallback(() => {
    slot.cancel();
    setPending(null);
  }, [slot]);

  const { mutate: refine } = refineMutation;
  const refinePhoto = useCallback(() => refine(), [refine]);

  // Підсумок ЗАВЖДИ перераховується з позицій — тією самою
  // `sumMacrosNullable`, якою його рахує сервер. Тримати тут окрему
  // арифметику означало б два джерела правди для числа, яке людина бачить
  // на екрані: прибрала рядок, а сума лишилась старою (ініціатива 0023).
  const withRecomputedTotal = useCallback(
    (
      result: NutritionPhotoResult,
      items: NutritionPhotoItem[],
    ): NutritionPhotoResult => ({
      ...result,
      items,
      macros: sumMacrosNullable(items.map((i) => i.macros)),
    }),
    [],
  );

  const removePhotoItem = useCallback(
    (index: number) => {
      setPhotoResult((prev) => {
        if (!prev) return prev;
        const items = prev.items.filter((_, i) => i !== index);
        // Порожній список не лишаємо: без жодної позиції картка показала б
        // прочерки замість КБЖВ і кнопку збереження порожнього прийому.
        if (!items.length) return prev;
        return withRecomputedTotal(prev, items);
      });
    },
    [withRecomputedTotal],
  );

  const addPhotoItem = useCallback(
    (item: NutritionPhotoItem) => {
      setPhotoResult((prev) =>
        prev ? withRecomputedTotal(prev, [...prev.items, item]) : prev,
      );
    },
    [withRecomputedTotal],
  );

  return {
    fileRef,
    photoPreviewUrl,
    removePhotoItem,
    addPhotoItem,
    photoResult,
    lastPhotoPayload,
    answers,
    setAnswers,
    note,
    setNote,
    portionGrams,
    setPortionGrams,
    onPickPhoto,
    analyzePhoto,
    refinePhoto,
    // `NutritionApp`'s shared `busy`/`statusText` flip for every nutrition
    // mutation (pantry writes, recipe/day-plan fetches, …), not just this
    // one — that's why they only drive the top-of-page Banner. These two
    // are scoped to `usePhotoAnalysis`'s own mutations so `PhotoAnalyzeCard`
    // can render an inline "Аналізую фото…" status that is never
    // wrong-attributed to an unrelated busy flow (page-audit
    // nutrition-overview-01, issue 3).
    isAnalyzing: pending === "analyze",
    isRefining: pending === "refine",
    cancel,
  };
}
