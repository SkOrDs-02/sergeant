/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Card } from "@shared/components/ui/Card";
import { Input, Textarea } from "@shared/components/ui/Input";
import { Button } from "@shared/components/ui/Button";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Sheet } from "@shared/components/ui/Sheet";
import { DictateButton } from "@shared/components/ui/voice/DictateButton";
import { messages } from "@shared/i18n/uk";
import { NAME_MAX_LEN, NOTE_MAX_LEN } from "@shared/lib/text/limits";
import { isTextEntryElement } from "@shared/lib/platform/softKeyboard";
import {
  blurActiveField,
  keepFieldFocusProps,
} from "@shared/lib/ui/keepFieldFocus";
import { usePantryFirstPullPending } from "../hooks/usePantryFirstPullPending";
import { formatPantryQty } from "../lib/formatPantryQty";
import { PantryListGuide, PantryParsePreview } from "./PantryParsePanel";
import { PantryAmbiguousQtyPrompt } from "./PantryAmbiguousQtyPrompt";
import { PantrySourceTabs, type PantryInputMode } from "./PantrySourceTabs";
import type { PantryParsePreview as PantryParsePreviewData } from "../hooks/useNutritionPantries";
import { groupItemsByCategory } from "../lib/foodCategories";
import { usePantryCategoryRefine } from "../hooks/usePantryCategoryRefine";
import type { FoodCategory } from "../lib/foodCategories";
import type { PantryItem } from "../lib/pantryTextParser";
import type { PantryItemSource } from "@sergeant/nutrition-domain";
import { isPantryItemLowStock } from "../lib/pantryLowStock";
import type { AmbiguousPantryUnit } from "../lib/pantryAmbiguousUnitMemory";

/**
 * Мінімальний "view-shape" елемента комори для `ItemRow`. Runtime-потік
 * приносить сюди і канонічний `PantryItem`, і сирі результати парсера
 * (`parseLoosePantryText`), у яких `qty`/`unit` можуть бути `null`. Тому
 * поля свідомо optional — шлях до рендеру не повинен падати на відсутніх
 * значеннях, але типізуючий контракт відсікає "тихі" перейменування
 * полів (`name` → `title`), які раніше провалювались у `: any`.
 */
type PantryItemView = Partial<PantryItem> & {
  name?: string;
  /** Місце зберігання позиції. Відсутнє лише на легасі-шляху сирого тексту. */
  pantryId?: string;
};

interface ItemRowProps {
  item: PantryItemView;
  idx: number;
  editItemAt: (idx: number) => void;
  removeItemAtOrByName: (idx: number, name?: string) => void;
  busy: boolean;
}

/**
 * Фактичні покупки, що злились у позицію. Кількості вже в базовій одиниці
 * (інваріант картки продукту), тож `formatReceiptQty` тут просто форматує
 * число з одиницею, а не розбирає фасування.
 */
function VariantList({ sources }: { sources: readonly PantryItemSource[] }) {
  return (
    <ul className="pl-4 pb-2 grid gap-0.5">
      {sources.map((s, i) => (
        <li
          key={`${s.name}_${s.addedAt ?? ""}_${i}`}
          className="flex items-baseline justify-between gap-2"
        >
          <span className="min-w-0 text-style-caption text-subtle truncate">
            {s.name}
          </span>
          <span className="shrink-0 text-style-caption text-subtle tabular-nums">
            {/*
              «2 × 250 мл», а не «500 мл»: пляшки 500 мл людина не купувала,
              і побачити її серед своїх покупок означає не впізнати власну
              комору. Розмір фасування деривується, бо `qty` варіанта — це
              вже добуток (`units.ts` § receiptPackCount).
            */}
            {s.packCount && s.packCount > 1
              ? `${s.packCount} × ${formatPantryQty(s.qty / s.packCount, s.unit)}`
              : formatPantryQty(s.qty, s.unit)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ItemRow({
  item,
  idx,
  editItemAt,
  removeItemAtOrByName,
  busy,
}: ItemRowProps) {
  // Сирий `unit` із чека Сільпо буває фасуванням («0,25л»), не одиницею
  // виміру, тож `${qty} ${unit}` давало «2 0,25л».
  const qtyLabel = formatPantryQty(item?.qty, item?.unit);
  const sources = Array.isArray(item?.sources) ? item.sources : [];
  // Контрол розгортання — лише від ДВОХ покупок: на одній розкривати
  // нічого, і зайва стрілка читалась би як обіцянка деталей, яких немає.
  const expandable = sources.length >= 2;
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-2 group min-h-[44px]">
        <button
          type="button"
          onClick={() => editItemAt(idx)}
          disabled={busy}
          // `items-center` тримає текст по центру 44px-кнопки, а базову
          // лінію між назвою і кількістю дає внутрішній `items-baseline`.
          className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-[44px] rounded-lg focus-ring"
          aria-label={`Редагувати ${item?.name || "продукт"}`}
        >
          {/*
           * `title` тут не косметика: назви з чека довші за рядок майже
           * завжди («Йогурт Галичина Карпатський чорниця» - 248 px при
           * доступних 202), і без підказки повний текст видно лише в
           * аркуші редагування (браузерний аудит 2026-09-01).
           */}
          <span className="min-w-0 flex-1 grid">
            <span
              className="text-style-body font-semibold text-text truncate"
              title={item?.name || undefined}
            >
              {item?.name || "—"}
            </span>
            {isPantryItemLowStock(item) && (
              <span className="text-style-caption text-muted truncate">
                {messages.nutrition.pantryLowStock.badge}
              </span>
            )}
          </span>
          {qtyLabel && (
            <span className="shrink-0 text-style-body font-medium text-text tabular-nums">
              {qtyLabel}
            </span>
          )}
        </button>
        {expandable && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={
              open
                ? messages.nutrition.pantrySources.collapseLabel
                : messages.nutrition.pantrySources.expandLabel
            }
            className="shrink-0 touch-target flex items-center justify-center rounded-lg px-1 text-style-caption text-subtle hover:text-text focus-ring transition-colors"
          >
            <MorphChevron open={open} className="text-subtle" />
          </button>
        )}
        <Button
          variant="ghost"
          size="xs"
          iconOnly
          onClick={() => removeItemAtOrByName(idx, item?.name)}
          disabled={busy}
          aria-label={`Прибрати ${item?.name || "продукт"}`}
          title="Прибрати"
          className="shrink-0 text-subtle pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100 hover:text-danger-strong"
        >
          ×
        </Button>
      </div>
      {expandable && open && <VariantList sources={sources} />}
    </div>
  );
}

interface CategorySectionProps {
  cat: Pick<FoodCategory, "id" | "label">;
  items: Array<{ item: PantryItemView; idx: number }>;
  editItemAt: (idx: number) => void;
  removeItemAtOrByName: (idx: number, name?: string) => void;
  busy: boolean;
  defaultOpen: boolean;
}

function CategorySection({
  cat,
  items,
  editItemAt,
  removeItemAtOrByName,
  busy,
  defaultOpen,
}: CategorySectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-baseline justify-between w-full gap-2 min-h-[44px] text-left rounded-lg focus-ring"
        aria-expanded={open}
      >
        <span className="flex min-w-0 flex-col">
          <SectionHeading as="span" size="md" className="truncate">
            {cat.label}
          </SectionHeading>
          {!open && items[0] && (
            <span className="text-style-caption text-muted truncate">
              {items.length === 1
                ? [
                    items[0].item.name,
                    formatPantryQty(items[0].item.qty, items[0].item.unit),
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : items
                    .slice(0, 2)
                    .map(({ item }) => item.name)
                    .join(", ")}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-style-caption text-subtle">
          <span className="tabular-nums">{items.length}</span>
          <MorphChevron open={open} className="text-subtle" />
        </span>
      </button>
      {open && (
        <div className="divide-y divide-line border-t border-line">
          {items.map(({ item, idx }) => (
            <ItemRow
              key={`${String(item?.name || idx)}_${idx}`}
              item={item}
              idx={idx}
              editItemAt={editItemAt}
              removeItemAtOrByName={removeItemAtOrByName}
              busy={busy}
            />
          ))}
        </div>
      )}
    </section>
  );
}

interface InventoryCardProps {
  effectiveItems: PantryItemView[];
  editItemAt: (idx: number) => void;
  removeItemAtOrByName: (idx: number, name?: string) => void;
  pantryItemsLength: number;
  busy: boolean;
  placeFilter: string | null;
  onAdd: () => void;
  placeSelector?: ReactNode;
}

function InventoryCard({
  effectiveItems,
  editItemAt,
  removeItemAtOrByName,
  pantryItemsLength,
  busy,
  placeFilter,
  onAdd,
  placeSelector,
}: InventoryCardProps) {
  const userToggledRef = useRef(false);
  const [mainOpen, setMainOpen] = useState(true);

  // Групування рахується по ПОВНОМУ списку, а фільтр звужує вже його.
  // Інакше `idx` усередині категорії перестав би бути глобальною адресою
  // позиції, і редагування правило б чужий продукт.
  const itemNames = useMemo(
    () =>
      effectiveItems
        .map((it) => it?.name)
        .filter((n): n is string => typeof n === "string" && n !== ""),
    [effectiveItems],
  );
  // Рівень 2: локальні рішення кешу; рівень 3 (фонове дозапитування) стартує
  // після першого рендера і рендер не блокує.
  const decide = usePantryCategoryRefine(itemNames);
  const groups = useMemo(() => {
    const all = groupItemsByCategory<PantryItemView>(effectiveItems, decide);
    if (!placeFilter) return all;
    return all
      .map((g) => ({
        ...g,
        items: g.items.filter(({ item }) => item?.pantryId === placeFilter),
      }))
      .filter((g) => g.items.length > 0);
  }, [effectiveItems, placeFilter, decide]);

  const visibleCount = useMemo(
    () => groups.reduce((sum, g) => sum + g.items.length, 0),
    [groups],
  );

  useEffect(() => {
    if (userToggledRef.current) return;
    setMainOpen(true);
  }, [effectiveItems.length]);

  if (effectiveItems.length === 0) {
    return (
      <Card className="p-4">
        <EmptyState compact title={messages.nutrition.pantryEmpty.title} />
      </Card>
    );
  }

  // Якщо позицій небагато — одразу розкриваємо категорії всередині.
  const openByDefault = effectiveItems.length <= 12;

  return (
    <Card className="p-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            userToggledRef.current = true;
            setMainOpen((v) => !v);
          }}
          className="flex flex-1 min-w-0 items-baseline justify-between gap-2 min-h-[44px] text-left rounded-lg focus-ring"
          aria-expanded={mainOpen}
        >
          <span className="flex min-w-0 items-baseline gap-2">
            <SectionHeading as="span" size="lg">
              Моя комора
            </SectionHeading>
            <span className="text-style-label text-subtle tabular-nums">
              (
              {placeFilter
                ? `${visibleCount} з ${pantryItemsLength}`
                : pantryItemsLength}
              )
            </span>
          </span>
          <MorphChevron open={mainOpen} className="text-subtle" />
        </button>
        <Button
          variant="outline"
          size="sm"
          onClick={onAdd}
          disabled={busy}
          aria-label="Додати продукти"
          className="shrink-0"
        >
          Додати
        </Button>
      </div>
      {placeSelector}

      {/* `grid-cols-[minmax(0,1fr)]`, а не дефолтний `auto`-трек: `auto`
          росте до min-content найширшої дитини, а min-content рядка комори —
          це повний текст назви під `truncate` (`white-space: nowrap`). Довгі
          назви з чека Сільпо через це розпирали картку за межі екрана. */}
      {mainOpen && (
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-5">
          {groups.map((g) => (
            <CategorySection
              key={g.cat.id}
              cat={g.cat}
              items={g.items}
              editItemAt={editItemAt}
              removeItemAtOrByName={removeItemAtOrByName}
              busy={busy}
              defaultOpen={openByDefault}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

interface PantryCardProps {
  busy: boolean;
  parsePantry: () => void;
  newItemName: string;
  setNewItemName: (v: string) => void;
  upsertItem: (raw: string | PantryItem | PantryItem[]) => boolean | void;
  pantryText: string;
  setPantryText: (v: string) => void;
  effectiveItems: PantryItemView[];
  editItemAt: (idx: number) => void;
  removeItemAtOrByName: (idx: number, name?: string) => void;
  pantryItemsLength: number;
  /**
   * Опційний agregated-summary комори (total, warnings). Shape-free —
   * не рендериться всередині цього файлу, лише пробрасується вгору.
   */
  pantrySummary?: unknown;
  onScanBarcode?: () => void;
  parsePreview?: PantryParsePreviewData | null;
  confirmParsePreview?: (items: PantryItem[]) => void;
  dismissParsePreview?: () => void;
  placeFilter: string | null;
  /**
   * Позиції комори — прокидається в `PantrySourceTabs` лише для дедупу
   * превʼю сегмента «З чека» (`SilpoPantryReplenishSheet`). Дефолт `[]`:
   * старі виклики без Сільпо-контексту (тести, снапшоти) сегмент і так не
   * побачать — гейт стоїть на `useSilpoSyncState` усередині.
   */
  pantryItems?: readonly Pick<PantryItem, "name">[];
  /**
   * UX-4 (аудит 2026-09-01) — позиції з `upsertItem`, чиє хвостове число без
   * одиниці лишилось неоднозначним. Необовʼязкові — сторінки, що ще не
   * прокидають підказку (тести, старі snapshot-и), просто її не бачать.
   */
  ambiguousPantryItems?: PantryItem[];
  resolveAmbiguousPantryItem?: (idx: number, unit: AmbiguousPantryUnit) => void;
  dismissAmbiguousPantryItem?: (idx: number) => void;
  /**
   * Запамʼятовує вибір «шт»/«г» для рядка режиму «Списком» одразу на тапі
   * (`PantryParsePreview`), незалежно від подальшого підтвердження списку.
   */
  rememberAmbiguousChoice?: (name: string, unit: AmbiguousPantryUnit) => void;
  /** Компактний вибір місця для шапки списку наповненої комори. */
  placeSelector?: ReactNode;
}

const NO_ITEMS: PantryItemView[] = [];

export function PantryCard({
  busy,
  parsePantry,
  newItemName,
  setNewItemName,
  upsertItem,
  pantryText,
  setPantryText,
  effectiveItems,
  editItemAt,
  removeItemAtOrByName,
  pantryItemsLength,
  onScanBarcode,
  parsePreview,
  confirmParsePreview,
  dismissParsePreview,
  placeFilter,
  ambiguousPantryItems,
  resolveAmbiguousPantryItem,
  dismissAmbiguousPantryItem,
  rememberAmbiguousChoice,
  pantryItems = [],
  placeSelector,
}: PantryCardProps) {
  const [mode, setMode] = useState<PantryInputMode>("single");
  const [addOpen, setAddOpen] = useState(false);
  // Локальні записи можуть надійти після першого символу. Зберігаємо
  // той самий input і фокус до додавання або переходу в аркуш.
  const [editingInline, setEditingInline] = useState(false);
  // Введене нічого не дало: поле лишається як є, а підказка каже, що додати.
  const [addHint, setAddHint] = useState("");
  const submitSingle = () => {
    if (upsertItem(newItemName) === false) {
      setAddHint(messages.nutrition.pantryNotUnderstood);
      return;
    }
    setAddHint("");
    setEditingInline(false);
    setNewItemName("");
  };
  // Перемикання «По одному» ↔ «Списком», поки людина друкує: нове поле
  // забирає фокус у старого, тож клавіатура не ховається між ними, а аркуш
  // не стрибає (фідбек власника 2026-11-19). В аркуші поле й так має
  // `autoFocus`, а в інлайн-формі на сторінці — лише якщо фокус уже був
  // у полі форми.
  const formRef = useRef<HTMLDivElement>(null);
  const [focusNewField, setFocusNewField] = useState(false);
  const changeMode = (next: PantryInputMode) => {
    const active = document.activeElement;
    setFocusNewField(
      isTextEntryElement(active) && Boolean(formRef.current?.contains(active)),
    );
    setMode(next);
  };

  // «Порожня» = у коморі немає ЗБЕРЕЖЕНИХ позицій. `effectiveItems` для
  // порожньої комори — це живий парс чернетки textarea («Списком»), тож
  // рахувати `empty` по ньому означало, що перша ж літера робила комору
  // «непорожньою»: інлайн-форма розмонтовувалась (фокус у `<body>`), а в
  // списку зʼявлявся фантом із назвою цієї літери (аудит 2026-10-01, ux-12).
  // Чернетка живе лише у формі: превʼю розбору — `PantryParsePreview`.
  const empty = pantryItemsLength === 0;
  // rel-10: порожня локальна комора до завершення першого pull ще не означає
  // «порожньо на акаунті»; форму додавання не показуємо, щоб не плодити дублі.
  const firstPullPending = usePantryFirstPullPending();
  const syncing = firstPullPending && empty;
  const inventoryItems = empty ? NO_ITEMS : effectiveItems;
  // Питання про одиницю чи превʼю розбору, що лишились після закриття
  // аркуша, повертають форму інлайн: інакше вони ховались би за кнопкою,
  // а позиції так і не потрапили б у комору.
  const hasPending =
    (ambiguousPantryItems?.length ?? 0) > 0 || Boolean(parsePreview);
  const formInline = empty || ((hasPending || editingInline) && !addOpen);

  const addForm = (
    <div ref={formRef}>
      <div className="mb-3">
        <PantrySourceTabs
          mode={mode}
          onModeChange={changeMode}
          onScanBarcode={onScanBarcode}
          pantryItems={pantryItems}
          upsertItem={upsertItem}
          busy={busy}
        />
      </div>

      {mode === "single" ? (
        <>
          <div className="flex gap-2 items-center">
            <Input
              value={newItemName}
              onChange={(e) => {
                if (formInline) setEditingInline(true);
                setNewItemName(e.target.value);
                if (addHint) setAddHint("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newItemName.trim()) submitSingle();
              }}
              error={Boolean(addHint)}
              // Placeholder не є доступною назвою: він зникає з першим
              // символом і не читається як мітка. Видиму мітку не ставимо:
              // поле живе в одному рядку з кнопкою «Додати», і заголовок
              // картки вже каже, що це комора (підтверджено живим прогоном
              // 2026-09-16: поле було єдиним на екрані без назви).
              aria-label="Назва продукту"
              placeholder="Продукт"
              // eslint-disable-next-line jsx-a11y/no-autofocus -- фокус лише в аркуші, відкритому тапом «Додати»
              autoFocus={!formInline || focusNewField}
              maxLength={NAME_MAX_LEN}
              disabled={busy}
            />
            <DictateButton
              module="nutrition"
              label="Надиктувати продукт"
              promptHint="Продукт у коморі: молоко 1 л, гречка 1 кг, яйця 10 штук, куряче філе."
              disabled={busy}
              onText={(text) => setNewItemName(text.slice(0, NAME_MAX_LEN))}
              onError={setAddHint}
            />
            <Button
              type="button"
              variant="solid"
              // Тап не забирає фокус із поля: клавіатура лишається для
              // наступного продукту, а аркуш не падає між `mousedown` і
              // `click` — інакше перший тап губився (`keepFieldFocus.ts`).
              {...keepFieldFocusProps}
              onClick={submitSingle}
              disabled={busy || !newItemName.trim()}
              // `h-11` = 2.75rem, а на 320px корінний шрифт 15px → 41.25px і провал
              // 44px-флору; px-флор під coarse pointer, як у `Input`.
              className="shrink-0 pointer-coarse:min-h-[44px]"
            >
              Додати
            </Button>
          </div>
          {addHint && (
            <p
              role="alert"
              className="mt-1.5 text-style-caption text-danger-strong dark:text-danger"
            >
              {addHint}
            </p>
          )}
        </>
      ) : (
        <div className="flex gap-2 items-start">
          <div className="min-w-0 flex-1">
            <Textarea
              value={pantryText}
              onChange={(e) => setPantryText(e.target.value)}
              // Назва з тієї ж причини, що й у `Input` режиму «По одному»
              // вище: видимої мітки в блоці немає, а плейсхолдер зникає з
              // першим символом (аудит 2026-09-16, WF-15). Формулювання
              // навмисно не містить слів «Додати»/«Прибрати»/«Редагувати»:
              // сусідні тести шукають саме їх підрядком через `getByLabelText`.
              aria-label="Список продуктів"
              // eslint-disable-next-line jsx-a11y/no-autofocus -- фокус лише в аркуші, відкритому тапом «Додати»
              autoFocus={!formInline || focusNewField}
              placeholder="Список продуктів"
              className="min-h-[96px] px-3 py-2.5"
              maxLength={NOTE_MAX_LEN}
              disabled={busy}
            />
          </div>
          <Button
            type="button"
            variant="solid"
            // Той самий захист тапу, що й у «Додати». Але після розбору
            // клавіатура ховається: інакше вона накрила б превʼю позицій,
            // яке зʼявляється нижче. Ховаємо вже в `click`, коли тап
            // зарахований.
            {...keepFieldFocusProps}
            onClick={() => {
              parsePantry();
              blurActiveField();
            }}
            disabled={busy || !pantryText.trim()}
            // Той самий 44px-флор, що й у «Додати» вище (ревʼю CodeRabbit 2026-08-26).
            className="shrink-0 mt-0.5 pointer-coarse:min-h-[44px]"
          >
            Розібрати
          </Button>
        </div>
      )}

      {mode === "list" && <PantryListGuide />}

      {ambiguousPantryItems &&
        ambiguousPantryItems.length > 0 &&
        resolveAmbiguousPantryItem &&
        dismissAmbiguousPantryItem && (
          <PantryAmbiguousQtyPrompt
            items={ambiguousPantryItems}
            onResolve={resolveAmbiguousPantryItem}
            onDismiss={dismissAmbiguousPantryItem}
            busy={busy}
          />
        )}

      {parsePreview && confirmParsePreview && dismissParsePreview && (
        <PantryParsePreview
          preview={parsePreview}
          onConfirm={confirmParsePreview}
          onDismiss={dismissParsePreview}
          busy={busy}
          onResolveAmbiguousUnit={(item, unit) =>
            rememberAmbiguousChoice?.(item.name, unit)
          }
        />
      )}
    </div>
  );

  if (syncing) {
    return (
      <Card className="p-4">
        <EmptyState
          compact
          title={messages.nutrition.pantrySyncing.title}
          description={messages.nutrition.pantrySyncing.description}
        />
      </Card>
    );
  }

  return (
    <>
      {formInline && (
        <Card className="p-4">
          <SectionHeading as="h2" size="lg" className="mb-3">
            Додати продукти
          </SectionHeading>
          {addForm}
        </Card>
      )}

      <InventoryCard
        effectiveItems={inventoryItems}
        editItemAt={editItemAt}
        removeItemAtOrByName={removeItemAtOrByName}
        pantryItemsLength={pantryItemsLength}
        busy={busy}
        placeFilter={placeFilter}
        onAdd={() => {
          setEditingInline(false);
          setAddOpen(true);
        }}
        placeSelector={placeSelector}
      />

      {/* Аркуш лишається відкритим після «Додати»: `upsertItem` не каже, чи
          позиція лягла, а тост «Додано …» уже підтверджує результат, тож
          наступний продукт вводиться без повторного відкриття. */}
      <Sheet
        open={addOpen && !empty}
        onClose={() => setAddOpen(false)}
        title="Додати продукти"
        panelClassName="nutrition-sheet"
        zIndex={90}
      >
        {addForm}
      </Sheet>
    </>
  );
}
