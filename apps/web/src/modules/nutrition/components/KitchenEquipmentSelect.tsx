/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Блок «Моя техніка» (спека `docs/work/specs/nutrition-kitchen-equipment.md`).
 * Один контрол на розділ «Меню», як і `PantryModeSelect`: значення живе в
 * `prefs.kitchenEquipment` (13 приладів) і `prefs.kitchenEquipmentCustom`
 * (до 5 своїх) і керує ТРЬОМА генераторами: рецептами, денним і тижневим
 * планом. Порожній список означає «техніку не вказано», тобто без обмежень.
 *
 * AI-CONTEXT: 13 чипів займають місце, тож блок згорнутий за замовчуванням
 * і в згорнутому вигляді показує лише підсумок. Чипи списку це перемикачі
 * (`aria-pressed`); свій прилад це завжди «увімкнений» чип, який знімається
 * хрестиком. Дотик ≥44px на coarse pointer (`pointer-coarse:`).
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from "react";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { cn } from "@shared/lib/ui/cn";
import {
  KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX,
  KITCHEN_EQUIPMENT_IDS,
  KITCHEN_EQUIPMENT_LABELS,
  applyDefaultStove,
  canonicalizeEquipment,
  equipmentNameKey,
  matchKitchenEquipment,
  normalizeCustomEquipment,
  normalizeKitchenEquipment,
  replaceKnownEquipmentIds,
  type KitchenEquipmentId,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { messages } from "@shared/i18n/uk";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";

const copy = messages.nutrition.kitchenEquipment;

const CHIP_BASE = cn(
  "inline-flex min-h-9 pointer-coarse:min-h-[44px] items-center gap-1.5",
  "rounded-lg px-3 text-style-label font-semibold touch-manipulation focus-ring",
  "motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-50",
);

/** Позначений чип: заливка чорнилом, як в усіх виборах (мова станів v3.1). */
const chipClass = (on: boolean) =>
  cn(CHIP_BASE, on ? "bg-text text-bg" : "bg-panel text-text hover:bg-panelHi");

interface KitchenEquipmentSelectProps {
  prefs: NutritionPrefs;
  setPrefs: Dispatch<SetStateAction<NutritionPrefs>>;
  disabled?: boolean | undefined;
}

export function KitchenEquipmentSelect({
  prefs,
  setPrefs,
  disabled,
}: KitchenEquipmentSelectProps) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [limitHit, setLimitHit] = useState(false);
  // Плиту ввімкнено автоматично разом із першим приладом: пояснення живе до
  // згортання блоку або наступної зміни списку.
  const [stoveAuto, setStoveAuto] = useState(false);
  // Куди повернути фокус після видалення свого приладу: назва сусіднього
  // чипа або `null` для поля «Свій прилад». Реф, а не стан: фокус це ефект.
  const focusAfter = useRef<{ name: string | null } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const customRefs = useRef(new Map<string, HTMLButtonElement>());

  // Відомі id для показу: у збереженому списку можуть бути й id новішого
  // клієнта, їх чипи не показують, але запис не губить (`replaceKnownEquipmentIds`).
  const owned = normalizeKitchenEquipment(prefs.kitchenEquipment);
  const custom = prefs.kitchenEquipmentCustom ?? [];
  const count = owned.length + custom.length;
  // Плиту могли зняти в іншому екземплярі блоку чи синком: пояснення лише
  // поки вона справді є в поточних prefs.
  const showStoveNote = stoveAuto && owned.includes("stove");
  // Поле цілей у DailyPlanCard так само вимкнене до першого pull (data-59/60):
  // зміна на порожній копії затерла б список з іншого пристрою.
  const firstPullLoading = useFirstCloudPullPhase() === "loading";
  const locked = Boolean(disabled) || firstPullLoading;
  // Найсвіжіші prefs для перевірки ліміту: дві швидкі дії до перемальовки не
  // мають бачити застарілий `custom`.
  const latestPrefs = useRef(prefs);
  useEffect(() => {
    latestPrefs.current = prefs;
  });

  const toggle = (id: KitchenEquipmentId) => {
    const nextOwned = (list: readonly KitchenEquipmentId[]) =>
      list.includes(id)
        ? list.filter((x) => x !== id)
        : normalizeKitchenEquipment([...list, id]);
    setStoveAuto(
      applyDefaultStove({ owned, custom }, { owned: nextOwned(owned), custom })
        .added,
    );
    setPrefs((p) => {
      const prevOwned = normalizeKitchenEquipment(p.kitchenEquipment);
      const prevCustom = p.kitchenEquipmentCustom ?? [];
      const next = applyDefaultStove(
        { owned: prevOwned, custom: prevCustom },
        { owned: nextOwned(prevOwned), custom: prevCustom },
      );
      // Завжди обидва ключі канонічною парою: рядок із одним ключем давав би
      // наступному патчу `[]` для другого і міг затерти список з іншого пристрою.
      const pair = canonicalizeEquipment(next.owned, next.custom);
      return {
        ...p,
        kitchenEquipment: replaceKnownEquipmentIds(
          p.kitchenEquipment,
          pair.owned,
        ),
        kitchenEquipmentCustom: pair.custom,
      };
    });
  };

  useEffect(() => {
    const want = focusAfter.current;
    if (!want) return;
    focusAfter.current = null;
    const target =
      (want.name ? customRefs.current.get(want.name) : null) ??
      inputRef.current;
    target?.focus();
  });

  const removeCustom = (name: string) => {
    setLimitHit(false);
    setStoveAuto(false);
    // Кнопка зникає разом із фокусом: передаємо його сусідові, інакше
    // клавіатурний користувач вилітає на початок сторінки.
    const idx = custom.indexOf(name);
    focusAfter.current = { name: custom[idx + 1] ?? custom[idx - 1] ?? null };
    setPrefs((p) => {
      const pair = canonicalizeEquipment(
        p.kitchenEquipment,
        (p.kitchenEquipmentCustom ?? []).filter((x) => x !== name),
      );
      return {
        ...p,
        kitchenEquipment: replaceKnownEquipmentIds(
          p.kitchenEquipment,
          pair.owned,
        ),
        kitchenEquipmentCustom: pair.custom,
      };
    });
  };

  /** Додавання назви до prefs: канонізація, плита за замовчуванням, невідомі id цілі. */
  const withCustomAdded = (p: NutritionPrefs, name: string) => {
    const prevOwned = normalizeKitchenEquipment(p.kitchenEquipment);
    const prevCustom = p.kitchenEquipmentCustom ?? [];
    const canon = canonicalizeEquipment(p.kitchenEquipment, [
      ...prevCustom,
      name,
    ]);
    const next = applyDefaultStove(
      { owned: prevOwned, custom: prevCustom },
      canon,
    );
    return {
      prefs: {
        ...p,
        kitchenEquipment: replaceKnownEquipmentIds(
          p.kitchenEquipment,
          next.owned,
        ),
        kitchenEquipmentCustom: next.custom,
      },
      stoveAdded: next.added,
    };
  };

  const addCustom = () => {
    const name = normalizeCustomEquipment([draft])[0];
    if (!name) {
      setDraft("");
      return;
    }
    // Ліміт перевіряємо за результатом канонізації на найсвіжіших prefs: назва
    // зі списку («Духовка») вмикає чип, дубль нічого не додає, а нова назва,
    // якої в результаті немає, впала в ліміт.
    const attempt = withCustomAdded(latestPrefs.current, name);
    const key = equipmentNameKey(name);
    const landed =
      matchKitchenEquipment(name) !== null ||
      attempt.prefs.kitchenEquipmentCustom.some(
        (c) => equipmentNameKey(c) === key,
      );
    if (!landed) {
      setLimitHit(true);
      return;
    }
    setLimitHit(false);
    latestPrefs.current = attempt.prefs;
    setStoveAuto(attempt.stoveAdded);
    setPrefs((p) => withCustomAdded(p, name).prefs);
    setDraft("");
  };

  const onDraftKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addCustom();
  };

  const summary =
    count > 0 ? copy.summary.replace("{n}", String(count)) : copy.summaryEmpty;

  return (
    <div>
      <button
        type="button"
        aria-label={summary}
        className="flex min-h-[52px] w-full items-center gap-3 rounded-lg text-left text-style-body focus-ring"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen((v) => !v);
          setStoveAuto(false);
        }}
      >
        <span className="flex-1 font-semibold text-text">{copy.title}</span>
        <span className="text-muted tabular-nums">
          {count > 0 ? count : copy.none}
        </span>
        <MorphChevron open={open} className="text-subtle" />
      </button>
      {open && (
        <div id={panelId} className="mt-1 grid gap-3">
          <span className="block text-style-caption text-muted">
            {copy.hint}
          </span>
          <div
            role="group"
            aria-label={copy.title}
            className="flex flex-wrap gap-2"
          >
            {KITCHEN_EQUIPMENT_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={owned.includes(id)}
                disabled={locked}
                className={chipClass(owned.includes(id))}
                onClick={() => toggle(id)}
              >
                {KITCHEN_EQUIPMENT_LABELS[id]}
              </button>
            ))}
            {custom.map((name) => (
              <button
                key={name}
                type="button"
                ref={(el) => {
                  if (el) customRefs.current.set(name, el);
                  else customRefs.current.delete(name);
                }}
                aria-label={copy.customRemoveAria.replace("{name}", name)}
                disabled={locked}
                className={chipClass(true)}
                onClick={() => removeCustom(name)}
              >
                {name}
                <Icon name="close" size="sm" aria-hidden />
              </button>
            ))}
          </div>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Input
                ref={inputRef}
                size="sm"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setLimitHit(false);
                }}
                onKeyDown={onDraftKey}
                placeholder={copy.customPlaceholder}
                aria-label={copy.customAriaLabel}
                maxLength={KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX}
                showCharCount={false}
                disabled={locked}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addCustom}
              disabled={locked || !draft.trim()}
            >
              {copy.customAdd}
            </Button>
          </div>
        </div>
      )}
      {/* Живі регіони змонтовані завжди (без display:none): скрінрідер
          озвучує лише зміну тексту в регіоні, що вже був у DOM. Порожні
          вони не мають висоти. */}
      <div
        aria-live="polite"
        className={cn("text-style-caption text-muted", showStoveNote && "mt-2")}
      >
        {showStoveNote ? copy.stoveAutoAdded : null}
      </div>
      <div
        role="status"
        className={cn("text-style-caption text-muted", limitHit && "mt-2")}
      >
        {limitHit ? copy.customLimit : null}
      </div>
    </div>
  );
}
