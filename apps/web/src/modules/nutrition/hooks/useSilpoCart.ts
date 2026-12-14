/**
 * Last validated: 2026-08-18
 * Status: Active
 *
 * «У кошик Сільпо» зі списку покупок (Silpo integration трек G, спека
 * `docs/work/specs/silpo-mcp-integration.md` §
 * «Cart (MCP write path)»).
 *
 * Флоу: `cartPreview(items)` — search-only, ніколи не пише в кошик —
 * повертає по одному result на позицію запиту (топ-матч + до 2
 * альтернатив, або `unmatched: true`). Локальний стан (`rowState`) тримає
 * те, що користувач ще МІГ змінити: увімк/вимк рядка, обрана альтернатива,
 * кількість — усе це seed-иться з preview-відповіді один раз (render-phase
 * adjustment, той самий idiom, що `useSilpoPantryReplenish`) і далі живе
 * незалежно від рефетчів. `apply()` пише в зовнішній кошик РІВНО відмічені
 * позиції — нічого мовчки (той самий інваріант, що й pantry-replenish).
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError, silpoApi } from "@shared/api";
import type {
  SilpoCartDto,
  SilpoCartMatchDto,
  SilpoCartPreviewItem,
  SilpoCartPreviewResponse,
} from "@shared/api";
import { silpoKeys } from "@shared/lib/api/queryKeys";
import { normalizeQty, seedQty } from "../lib/silpoCartQty";

export interface SilpoCartRow {
  /** Оригінальний рядок запиту (назва позиції списку покупок). */
  query: string;
  matches: SilpoCartMatchDto[];
  /** `true` — жодного придатного кандидата (порожні `matches`). */
  unmatched: boolean;
  /** Увімкнено = піде в `cartApply()` при підтвердженні. */
  checked: boolean;
  qty: number;
  /** `lagerId` обраного матчу (топ або альтернатива). `null` для `unmatched`. */
  selectedLagerId: string | null;
}

/** Категорії помилок Silpo cart API — банер підказує різну дію під кожну. */
export type SilpoCartErrorKind =
  "not_connected" | "reauth_required" | "unavailable" | "unknown" | null;

function silpoCartErrorKind(error: unknown): SilpoCartErrorKind {
  if (error == null) return null;
  if (!isApiError(error)) return "unknown";
  const body = error.body;
  const code =
    body && typeof body === "object" && "code" in body
      ? (body as { code?: unknown }).code
      : undefined;
  switch (code) {
    case "SILPO_NOT_CONNECTED":
      return "not_connected";
    case "SILPO_REAUTH_REQUIRED":
      return "reauth_required";
    case "SILPO_RATE_LIMITED":
    case "SILPO_UPSTREAM_ERROR":
    case "SILPO_SCHEMA_DRIFT":
    case "SILPO_TOOL_ERROR":
    case "SILPO_DISABLED":
    case "SILPO_CONFIG_MISSING":
      return "unavailable";
    default:
      return "unknown";
  }
}

/**
 * Кандидат, який стає дефолтом рядка: перший ДОСТУПНИЙ, інакше просто
 * перший. Класти в кошик те, чого немає у філії, безглуздо, а Сільпо все
 * одно повертає такі хіти у видачі.
 *
 * Живе окремою функцією, бо дефолт потрібен у ДВОХ місцях — seed і fallback
 * у `rows`. Доки логіка стояла інлайном двічі, вони встигли розійтись:
 * seed брав перший доступний, а fallback — `matches[0]`, тож той самий
 * рядок читався по-різному залежно від того, чи встиг спрацювати seed.
 */
function pickDefaultMatch(
  matches: readonly SilpoCartMatchDto[],
): SilpoCartMatchDto | undefined {
  return matches.find((m) => m.available) ?? matches[0];
}

interface RowLocalState {
  checked: boolean;
  qty: number;
  selectedLagerId: string | null;
}

export interface UseSilpoCartParams {
  /** Хук фетчить preview лише поки `true` — керує викликач (відкритий sheet). */
  enabled: boolean;
  items: SilpoCartPreviewItem[];
  /**
   * Кількість зі списку покупок як текст («360 г»), за індексом `items`.
   * Лише для стартової кількості рядка; у запит і ключ preview не йде.
   */
  needs?: readonly (string | undefined)[];
}

export function useSilpoCart({ enabled, items, needs }: UseSilpoCartParams) {
  const queryClient = useQueryClient();

  const previewQuery = useQuery<SilpoCartPreviewResponse>({
    queryKey: silpoKeys.cartPreview(items),
    queryFn: ({ signal }) => silpoApi.cartPreview(items, { signal }),
    enabled: enabled && items.length > 0,
    // Кожне відкриття шіта мусить бачити свіжі ціни/наявність каталогу —
    // preview не той стан, який варто тримати "stale, але ок".
    staleTime: 0,
    // Рейт-ліміт/апстрім-збій показуємо явним банером із кнопкою "Повторити",
    // а не мовчазними фоновими ретраями, які просто спалюють квоту.
    retry: false,
  });

  const [rowState, setRowState] = useState<Record<number, RowLocalState>>({});
  // Seed рівно один раз на нову відповідь preview — порівнюємо з референсом
  // самого обʼєкта відповіді, не з `rows` (які вже похідні від
  // `rowState`+`data` і тому завжди "змінились" би).
  const [seededData, setSeededData] = useState<SilpoCartPreviewResponse | null>(
    null,
  );
  // Лише поки шіт відкритий: закритий рендер засіяв би кількість із
  // потреби, яка до наступного відкриття може змінитись.
  if (enabled && previewQuery.data && previewQuery.data !== seededData) {
    const next: Record<number, RowLocalState> = {};
    previewQuery.data.results.forEach((r, i) => {
      const top = pickDefaultMatch(r.matches);
      next[i] = {
        checked: !r.unmatched && top?.available === true,
        qty: seedQty(top, needs?.[i], items[i]?.quantity),
        selectedLagerId: top ? top.lagerId : null,
      };
    });
    setSeededData(previewQuery.data);
    setRowState(next);
  }

  const rows: SilpoCartRow[] = useMemo(() => {
    const results = previewQuery.data?.results ?? [];
    return results.map((r, i) => {
      const local = rowState[i];
      // Той самий дефолт, що й у seed вище — інакше рядок до seed і після
      // нього описує різні товари.
      const fallbackTop = pickDefaultMatch(r.matches);
      return {
        query: r.query,
        matches: r.matches,
        unmatched: r.unmatched,
        checked:
          local?.checked ?? (!r.unmatched && fallbackTop?.available === true),
        qty: local?.qty ?? seedQty(fallbackTop, needs?.[i], items[i]?.quantity),
        selectedLagerId: local?.selectedLagerId ?? fallbackTop?.lagerId ?? null,
      };
    });
  }, [previewQuery.data, rowState, needs, items]);

  const selectedRows = useMemo(
    () => rows.filter((r) => r.checked && r.selectedLagerId != null),
    [rows],
  );

  const totalKop = useMemo(
    () =>
      // Ваговий рядок: ціна за кг × кілограми, тож сума може мати частку
      // копійки. Округлюємо раз, на загальній сумі.
      Math.round(
        selectedRows.reduce((sum, r) => {
          const match = r.matches.find((m) => m.lagerId === r.selectedLagerId);
          return sum + (match ? match.priceKop * r.qty : 0);
        }, 0),
      ),
    [selectedRows],
  );

  function patchRow(index: number, patch: Partial<RowLocalState>) {
    setRowState((cur) => {
      const row = rows[index];
      const base: RowLocalState = cur[index] ?? {
        checked: row?.checked ?? false,
        qty: row?.qty ?? 1,
        selectedLagerId: row?.selectedLagerId ?? null,
      };
      return { ...cur, [index]: { ...base, ...patch } };
    });
  }

  function toggleRow(index: number) {
    const row = rows[index];
    if (!row) return;
    patchRow(index, { checked: !row.checked });
  }

  function selectedMatchOf(index: number, lagerId?: string | null) {
    const row = rows[index];
    const id = lagerId ?? row?.selectedLagerId;
    return row?.matches.find((m) => m.lagerId === id);
  }

  function setQty(index: number, qty: number) {
    if (!Number.isFinite(qty) || qty <= 0) return;
    patchRow(index, { qty: normalizeQty(selectedMatchOf(index), qty) });
  }

  /**
   * Інша альтернатива може мати іншу природу кількості (ваговий проти
   * фасованого, інша фасовка), тож кількість рахується для неї заново.
   */
  function selectMatch(index: number, lagerId: string) {
    patchRow(index, {
      selectedLagerId: lagerId,
      qty: seedQty(
        selectedMatchOf(index, lagerId),
        needs?.[index],
        items[index]?.quantity,
      ),
    });
  }

  const applyMutation = useMutation<SilpoCartDto, unknown, void>({
    mutationFn: () => {
      const selections = selectedRows
        .filter(
          (r): r is SilpoCartRow & { selectedLagerId: string } =>
            r.selectedLagerId != null,
        )
        .map((r) => ({ lagerId: r.selectedLagerId, quantity: r.qty }));
      return silpoApi.cartApply(selections);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: silpoKeys.cart() });
    },
  });

  /**
   * Спорожнити зовнішній кошик. Окрема мутація, а не «apply з порожнім
   * списком»: `cartApply` вимагає 1..100 позицій, і порожній запис для нього
   * — помилка валідації, а не «прибери все».
   */
  const clearMutation = useMutation<SilpoCartDto, unknown, void>({
    mutationFn: () => silpoApi.cartClear(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: silpoKeys.cart() });
    },
  });

  /** Скидає локальний вибір і результат apply — виклик при закритті шіта. */
  function reset() {
    setRowState({});
    setSeededData(null);
    applyMutation.reset();
    clearMutation.reset();
  }

  return {
    isLoading: previewQuery.isLoading,
    previewErrorKind: silpoCartErrorKind(previewQuery.error),
    refetchPreview: () => void previewQuery.refetch(),
    rows,
    checkedCount: selectedRows.length,
    totalKop,
    toggleRow,
    setQty,
    selectMatch,
    apply: () => applyMutation.mutate(),
    applyResult: applyMutation.data ?? null,
    applyPending: applyMutation.isPending,
    applyErrorKind: silpoCartErrorKind(applyMutation.error),
    clear: () => clearMutation.mutate(),
    clearResult: clearMutation.data ?? null,
    clearPending: clearMutation.isPending,
    clearErrorKind: silpoCartErrorKind(clearMutation.error),
    reset,
  };
}
