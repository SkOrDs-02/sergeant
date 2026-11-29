/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Розбір списку комори («Списком»): запит до AI з локальним фолбеком,
 * превʼю й підтвердження. Винесено з `useNutritionPantries.ts` (Hard Rule
 * #18).
 *
 * AI-CONTEXT: розбір списку ніколи не має лишати користувача з нулем
 * позицій. Сервер віддає 200 з порожнім `items`, коли модель обірвала
 * JSON (`extractJsonFromText` повертає null), тому фолбек на локальний
 * regex-парсер висить і на `onSuccess`, і на `onError`. Результат не
 * мерджиться одразу — лягає у превʼю, яке підтверджує користувач.
 */
import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { nutritionApi } from "@shared/api";
import type { Pantry } from "@sergeant/nutrition-domain";
import { formatNutritionError, PARSE_FAILED } from "../lib/nutritionErrors";
import { parseLoosePantryText, type PantryItem } from "../lib/pantryTextParser";
import { coverAiParse, unparsedPantryLines } from "../lib/pantryUnparsed";
import {
  normalizeIncomingItems,
  type PantryReplenishLine,
} from "./usePantryReplenishWrite";

interface ParsePantryVariables {
  pantryId: string;
  text: string;
}

/** Звідки взялись позиції у превʼю — впливає лише на копірайт підказки. */
export type PantryParseSource = "ai" | "local";

export interface PantryParsePreview {
  items: PantryItem[];
  source: PantryParseSource;
  /**
   * Місце, у чернетці якого лежав текст. Потрібне не для розкладання
   * (позиції їдуть по вгаданих місцях), а щоб очистити рівно ту чернетку,
   * з якої розбір запускався.
   */
  pantryId: string;
  /** Рядки введеного тексту, з яких не вийшло жодної позиції. */
  unparsed?: string[];
  /**
   * Позиції з індексу `deviceParsedFrom` розібрані локальним парсером: модель
   * їх не повернула (D3). Превʼю позначає їх «на пристрої».
   */
  deviceParsedFrom?: number;
}

export interface UsePantryParseParams {
  guard: (feature: "pantry-parse", run: () => void) => void;
  draftPantryId: string;
  pantryText: string;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setErr: Dispatch<SetStateAction<string>>;
  setStatusText: Dispatch<SetStateAction<string>>;
  setPantries: Dispatch<SetStateAction<Pantry[]>>;
  mergeParsedItems: (items: PantryItem[]) => PantryReplenishLine[];
}

export function usePantryParse({
  guard,
  draftPantryId,
  pantryText,
  setBusy,
  setErr,
  setStatusText,
  setPantries,
  mergeParsedItems,
}: UsePantryParseParams) {
  const [parsePreview, setParsePreview] = useState<PantryParsePreview | null>(
    null,
  );

  const applyParseResult = (
    pantryId: string,
    text: string,
    aiItems: unknown,
  ) => {
    const fromAi = Array.isArray(aiItems)
      ? normalizeIncomingItems(aiItems as PantryItem[])
      : [];
    if (fromAi.length > 0) {
      // Модель могла мовчки загубити рядок: добираємо різницю «введене ↔
      // відповідь» локальним парсером, решта йде в «Не розібрав» (D3).
      const { deviceItems, unparsed } = coverAiParse(text, fromAi);
      setParsePreview({
        items: [...fromAi, ...deviceItems],
        source: "ai",
        pantryId,
        unparsed,
        ...(deviceItems.length > 0 ? { deviceParsedFrom: fromAi.length } : {}),
      });
      return true;
    }
    const local = parseLoosePantryText(text);
    if (local.length > 0) {
      setParsePreview({
        items: local,
        source: "local",
        pantryId,
        unparsed: unparsedPantryLines(text),
      });
      return true;
    }
    return false;
  };

  const parsePantryMutation = useMutation({
    mutationFn: ({ pantryId, text }: ParsePantryVariables) => {
      if (!text) throw new Error("Надиктуй/впиши список продуктів.");
      return nutritionApi
        .parsePantry({ text, locale: "uk-UA" })
        .then((data) => ({
          data,
          pantryId,
          text,
        }));
    },
    onMutate: () => {
      setBusy(true);
      setErr("");
      setParsePreview(null);
      setStatusText("Розбираю список…");
    },
    onSuccess: ({ data, pantryId, text }) => {
      if (!applyParseResult(pantryId, text, data?.items)) {
        setErr(PARSE_FAILED);
      }
    },
    onError: (err, { pantryId, text }) => {
      if (!applyParseResult(pantryId, text, null)) {
        setErr(formatNutritionError(err, PARSE_FAILED));
      }
    },
    onSettled: () => {
      setStatusText("");
      setBusy(false);
    },
  });

  const confirmParsePreview = (items: PantryItem[]) => {
    if (!items.length || !parsePreview) return;
    const draftId = parsePreview.pantryId;
    setPantries((cur) =>
      cur.map((p) => (p.id === draftId ? { ...p, text: "" } : p)),
    );
    // Той самий шлях, що й ручне додавання: злиття по місцях, подія
    // `replenish` на кожну позицію з кількістю і тост «куди лягло» (ADR-0077).
    mergeParsedItems(normalizeIncomingItems(items));
    setParsePreview(null);
  };

  const dismissParsePreview = () => setParsePreview(null);

  const parsePantry = useCallback(() => {
    const pantryId = draftPantryId;
    const text = pantryText.trim();
    let ran = false;
    guard("pantry-parse", () => {
      ran = true;
      parsePantryMutation.mutate({ pantryId, text });
    });
    // Гейт стоїть лише заради AI-виклику (ручка за сесією). Без акаунта чи
    // мережі розбір іде на пристрої тим самим локальним парсером, що й
    // фолбек: гість не впирається в «працює після входу».
    if (!ran) {
      setErr("");
      setParsePreview(null);
      if (!applyParseResult(pantryId, text, null)) setErr(PARSE_FAILED);
    }
  }, [guard, parsePantryMutation, draftPantryId, pantryText, setErr]);

  return {
    parsePantry,
    parsePreview,
    confirmParsePreview,
    dismissParsePreview,
  };
}
