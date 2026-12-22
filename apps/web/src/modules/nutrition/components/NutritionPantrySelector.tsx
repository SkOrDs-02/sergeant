/**
 * Last validated: 2026-09-08
 * Status: Active
 *
 * Фільтр місць зберігання. Саме фільтр, а не вкладки: вкладки роблять
 * кожне місце окремим екраном і повертають ту саму сліпоту («що є вдома?»),
 * тільки під іншим ярликом. Категорії лишаються головним групуванням —
 * місце звужує список.
 *
 * ОДИН нативний селект, а не рядок чипів. Чипи були першою спробою і
 * програли на 393px: чотири штуки не влазять у рядок, з переносом займають
 * два ряди й перетягують увагу на себе, а з горизонтальним скролом ховають
 * місце за краєм (звіт власника 2026-09-02). Селект показує поточне місце
 * одним рядком і відкриває повний список в один тап, тобто дає ту саму
 * прямоту без ваги. Дефолт «Усі місця» — те, заради чого активної комори й
 * позбулись.
 */
import { Select } from "@shared/components/ui/Select";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import type { Pantry } from "@sergeant/nutrition-domain";
import type { useNutritionPantries } from "../hooks/useNutritionPantries";

type PantryController = ReturnType<typeof useNutritionPantries>;

/** Значення `<option>` для «без фільтра» — порожній рядок, не `null`. */
const ALL = "";
/** Не місце, а дія: відкриває керування місцями, фільтр не чіпає. */
const MANAGE = "__manage";

const t = nutritionPagesMessages.pantry;

interface NutritionPantrySelectorProps {
  pantry: PantryController;
  busy?: boolean;
  /** Селект текстом у шапці списку; керування місцями останнім пунктом. */
  compact?: boolean;
}

export function NutritionPantrySelector({
  pantry,
  busy,
  compact = false,
}: NutritionPantrySelectorProps) {
  const pantries: Pantry[] = Array.isArray(pantry.pantries)
    ? pantry.pantries
    : [];
  const { placeFilter, setPlaceFilter } = pantry;

  if (compact) {
    return (
      <div className="min-w-0">
        <Select
          size="sm"
          variant="ghost"
          value={placeFilter ?? ALL}
          onChange={(e) => {
            if (e.target.value === MANAGE) pantry.setPantryManagerOpen(true);
            else setPlaceFilter(e.target.value || null);
          }}
          disabled={busy}
          aria-label="Місце зберігання"
          className="min-h-[44px] truncate text-style-label font-semibold"
        >
          <option value={ALL}>Усі місця</option>
          {pantries.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || "Комора"}
            </option>
          ))}
          <option value={MANAGE}>{t.managePlaces}</option>
        </Select>
      </div>
    );
  }

  const controls = (
    <>
      <div className="min-w-0 flex-1">
        <Select
          value={placeFilter ?? ALL}
          onChange={(e) => setPlaceFilter(e.target.value || null)}
          disabled={busy}
          aria-label="Місце зберігання"
          className="truncate"
        >
          {/* Без чисел у підписах. «Усі місця (6)» читалось як «шість
          місць», хоча шість: це продукти (звіт власника 2026-09-02).
          Скільки позицій показано, каже заголовок списку. */}
          <option value={ALL}>Усі місця</option>
          {pantries.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || "Комора"}
            </option>
          ))}
        </Select>
      </div>
      <button
        type="button"
        onClick={() => pantry.setPantryManagerOpen(true)}
        disabled={busy}
        className="touch-target flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line text-text transition-colors hover:bg-line/40 focus-ring"
        aria-label="Керування місцями зберігання"
        title="Місця"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <circle cx="12" cy="12" r="1.5" />
          <circle cx="5" cy="12" r="1.5" />
          <circle cx="19" cy="12" r="1.5" />
        </svg>
      </button>
    </>
  );

  return <div className="mb-4 flex items-center gap-3">{controls}</div>;
}
