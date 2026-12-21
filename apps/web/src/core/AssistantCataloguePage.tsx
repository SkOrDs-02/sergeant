/**
 * Last validated: 2026-07-29
 * Status: Active
 */
import { useCallback, useMemo, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { ContentGroup } from "@shared/components/ui/ContentGroup";
import { Icon } from "@shared/components/ui/Icon";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { useLocalStorageState } from "@shared/hooks";
import { cn } from "@shared/lib/ui/cn";
import { fieldFocus } from "@shared/components/ui/Input";
import { searchFieldProps } from "@shared/lib/ui/searchFieldProps";
import { messages } from "@shared/i18n/uk";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import {
  ASSISTANT_CAPABILITIES,
  CAPABILITY_MODULE_META,
  capabilityAsksConfirmation,
  CAPABILITY_MODULE_ORDER,
  groupCapabilitiesByModule,
  isRecentCapability,
  pluralUa,
  searchCapabilities,
  type AssistantCapability,
  type CapabilityModule,
} from "@sergeant/shared";
import { CapabilityDetailModal } from "./components/CapabilityDetailModal";
import {
  groupIntoFamilies,
  type CapabilityFamily,
  type CatalogueEntry,
} from "./lib/assistantCatalogueFamilies";

interface AssistantCataloguePageProps {
  onClose: () => void;
}

// AI-NOTE: bumping the suffix invalidates older shapes if we change semantics.
const COLLAPSED_GROUPS_LS_KEY = "assistant_catalogue_collapsed_v1";

const isCapabilityModule = (v: unknown): v is CapabilityModule =>
  typeof v === "string" &&
  (CAPABILITY_MODULE_ORDER as readonly string[]).includes(v);

const isCollapsedShape = (v: unknown): v is CapabilityModule[] =>
  Array.isArray(v) && v.every(isCapabilityModule);

/**
 * Send a chat message via the typed `hubBus.openChat` signal. Avoids
 * importing the chat module directly from this page (and the cycle that
 * would create).
 *
 * - `autoSend=true` ⇒ assistant sends the message immediately;
 * - `autoSend=false` ⇒ message is prefilled into the input, waiting for the
 *   user to add details and hit enter.
 */
function dispatchOpenChat(message: string, autoSend: boolean): void {
  emitHubBus("openChat", { message, autoSend });
}

export function AssistantCataloguePage({
  onClose,
}: AssistantCataloguePageProps) {
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<AssistantCapability | null>(null);
  // AI-CONTEXT: persisting collapsed groups (not expanded) keeps "everything
  // open" the default — adding a new module to the registry stays visible
  // until the user explicitly collapses it.
  const [collapsedModules, setCollapsedModules] = useLocalStorageState<
    CapabilityModule[]
  >(COLLAPSED_GROUPS_LS_KEY, [], { validate: isCollapsedShape });

  const filtered = useMemo(
    () => (query.trim() ? searchCapabilities(query) : ASSISTANT_CAPABILITIES),
    [query],
  );
  const groups = useMemo(() => groupCapabilitiesByModule(filtered), [filtered]);
  const isSearching = query.trim().length > 0;

  const collapsedSet = useMemo(
    () => new Set(collapsedModules),
    [collapsedModules],
  );
  // While searching we always show matches expanded so the user can read
  // results without re-toggling each section. The persisted state is left
  // untouched so the previous layout returns once the query is cleared.
  const isModuleCollapsed = (module: CapabilityModule) =>
    !isSearching && collapsedSet.has(module);

  const toggleModule = useCallback(
    (module: CapabilityModule) => {
      setCollapsedModules((prev) =>
        prev.includes(module)
          ? prev.filter((m) => m !== module)
          : [...prev, module],
      );
    },
    [setCollapsedModules],
  );

  const allCollapsed =
    groups.length > 0 && groups.every((g) => collapsedSet.has(g.module));

  const toggleAll = useCallback(() => {
    if (allCollapsed) {
      setCollapsedModules([]);
    } else {
      setCollapsedModules(CAPABILITY_MODULE_ORDER.slice());
    }
  }, [allCollapsed, setCollapsedModules]);

  // UX-feedback 2026-05-08: previously a tap on a `requiresInput=false`
  // capability immediately closed the catalogue and dispatched the
  // prompt — the user only saw a blur (chat overlay opening) with no
  // explanation, examples, or "Спробувати" button. Now every capability
  // opens the same detail modal first; `requiresInput` only changes
  // whether the chat auto-sends the prompt or prefills it for editing.
  const handleActivate = (cap: AssistantCapability) => {
    setDetail(cap);
  };

  const handleTryFromDetail = (cap: AssistantCapability) => {
    setDetail(null);
    // AI-CONTEXT: keep `/assistant` mounted under the global chat sheet.
    // Calling `onClose()` navigates to Hub, whose route-change lifecycle
    // immediately dismisses the newly-opened overlay on real devices.
    // requiresInput=false ⇒ auto-send (no further details expected);
    // requiresInput=true ⇒ prefill so the user can finish the prompt.
    dispatchOpenChat(cap.prompt, !cap.requiresInput);
  };

  return (
    <main
      id="main"
      tabIndex={-1}
      // `#root` is `100dvh; overflow:hidden` (base.css), so document scroll
      // is disabled — a full-height page must own its scroll container.
      // `min-h-dvh` relied on the now-removed body scroll, which clipped
      // the ~80-item catalogue with no way to reach the rest. Use `h-dvh`
      // (self-sufficient 100dvh) rather than `h-app-dvh` (=height:100%),
      // because this standalone route's wrappers have no definite height
      // for a percentage to resolve against.
      className="h-dvh overflow-y-auto overscroll-contain bg-bg outline-none"
      style={{
        paddingTop: "max(1.25rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="max-w-2xl mx-auto px-5 pb-8 space-y-4">
        <div className="flex items-center gap-2 pt-6">
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Назад"
          >
            <Icon name="chevron-left" size="lg" />
          </Button>
        </div>

        <Card padding="lg">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <h1 className="text-style-title text-text leading-tight">
                {messages.sergeant.capabilitiesSectionTitle}
              </h1>
              <p className="text-style-body text-subtle mt-1 leading-relaxed">
                Натисни картку, щоб запустити дію або побачити приклади запитів.
              </p>
            </div>
          </div>
        </Card>

        <CapabilityLegend
          showNew={ASSISTANT_CAPABILITIES.some((item) =>
            isRecentCapability(item.since),
          )}
        />

        <div className="relative">
          <input
            type="search"
            {...searchFieldProps("capabilities-search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Пошук"
            className={cn(
              "w-full h-12 bg-panel border border-control rounded-lg px-3 text-style-body text-text placeholder:text-subtle outline-none",
              fieldFocus(false),
            )}
            aria-label="Пошук можливостей"
          />
        </div>

        {!isSearching && groups.length > 0 && (
          <div className="flex justify-end -mt-1">
            <Button
              variant="text"
              onClick={toggleAll}
              data-testid="catalogue-toggle-all"
            >
              {allCollapsed ? "Показати всі групи" : "Сховати всі групи"}
            </Button>
          </div>
        )}

        {filtered.length === 0 && (
          // Tier 2 канону порожніх станів (PR-C6, хвиля 8): `EmptyState` з
          // `role="status"` і дією, що усуває причину порожнечі.
          <EmptyState
            size="sm"
            title="Нічого не знайшов"
            description={`За запитом «${query}» нічого немає. Спробуй інший термін.`}
            showDescription
            action={
              <Button variant="outline" onClick={() => setQuery("")}>
                Скинути пошук
              </Button>
            }
          />
        )}

        <div className="space-y-3">
          {groups.map((g) => (
            <ModuleGroup
              key={g.module}
              module={g.module}
              capabilities={g.capabilities}
              collapsed={isModuleCollapsed(g.module)}
              flat={isSearching}
              onToggle={() => toggleModule(g.module)}
              onActivate={handleActivate}
            />
          ))}
        </div>
      </div>

      <CapabilityDetailModal
        capability={detail}
        onClose={() => setDetail(null)}
        onTryInChat={handleTryFromDetail}
      />
    </main>
  );
}

interface ModuleGroupProps {
  module: CapabilityModule;
  capabilities: readonly AssistantCapability[];
  collapsed: boolean;
  /** Під час пошуку показуємо самі можливості, без родин. */
  flat: boolean;
  onToggle: () => void;
  onActivate: (cap: AssistantCapability) => void;
}

function ModuleGroup({
  module,
  capabilities,
  collapsed,
  flat,
  onToggle,
  onActivate,
}: ModuleGroupProps) {
  const meta = CAPABILITY_MODULE_META[module];
  const headingId = `catalogue-module-${module}`;
  const listId = `catalogue-module-${module}-list`;
  return (
    <ContentGroup
      as="section"
      variant="bounded"
      className="overflow-hidden p-0"
      aria-labelledby={headingId}
    >
      <button
        type="button"
        onClick={onToggle}
        data-testid={`catalogue-module-${module}-toggle`}
        aria-expanded={!collapsed}
        aria-controls={listId}
        className={cn(
          "w-full flex items-center gap-3 text-left px-4 py-3",
          "hover:bg-panelHi/60 transition-colors",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus/45",
        )}
      >
        <span className="flex-1 min-w-0">
          <span
            id={headingId}
            className="block text-style-title font-semibold text-text leading-tight"
          >
            {meta.title}
          </span>
        </span>
        <MorphChevron open={!collapsed} className="text-subtle" />
      </button>
      {!collapsed && (
        <ul id={listId} className="border-t border-line divide-y divide-line">
          {(flat
            ? capabilities.map((capability): CatalogueEntry => ({
                kind: "single",
                capability,
              }))
            : groupIntoFamilies(capabilities)
          ).map((entry) =>
            entry.kind === "single" ? (
              <li key={entry.capability.id}>
                <CapabilityRow
                  capability={entry.capability}
                  onActivate={onActivate}
                />
              </li>
            ) : (
              <li key={entry.family.id}>
                <FamilyRow
                  family={entry.family}
                  items={entry.items}
                  onActivate={onActivate}
                />
              </li>
            ),
          )}
        </ul>
      )}
    </ContentGroup>
  );
}

interface FamilyRowProps {
  family: CapabilityFamily;
  items: readonly AssistantCapability[];
  onActivate: (cap: AssistantCapability) => void;
}

function FamilyRow({ family, items, onActivate }: FamilyRowProps) {
  const [open, setOpen] = useState(false);
  const listId = `catalogue-family-${family.id}`;
  return (
    <>
      <button
        type="button"
        data-testid={`catalogue-family-${family.id}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={listId}
        className={cn(
          "w-full text-left px-4 py-3 flex items-start gap-3",
          "hover:bg-panelHi/60 transition-colors",
          "focus-ring",
        )}
      >
        <span className="flex-1 min-w-0">
          <span className="block text-style-label text-text">
            {family.label}
          </span>
          <span className="block text-style-body text-subtle mt-0.5">
            {family.description}
          </span>
        </span>
        <span className="shrink-0 flex items-center gap-1 text-style-caption text-subtle mt-0.5">
          {items.length} {pluralUa(items.length, FAMILY_ACTION_FORMS)}
          <MorphChevron open={open} className="text-subtle" />
        </span>
      </button>
      {open && (
        <ul
          id={listId}
          className="ml-4 border-l border-line divide-y divide-line"
        >
          {items.map((cap) => (
            <li key={cap.id}>
              <CapabilityRow capability={cap} onActivate={onActivate} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const FAMILY_ACTION_FORMS = { one: "дія", few: "дії", many: "дій" } as const;

interface CapabilityRowProps {
  capability: AssistantCapability;
  onActivate: (cap: AssistantCapability) => void;
}

function CapabilityRow({ capability, onActivate }: CapabilityRowProps) {
  return (
    <button
      type="button"
      data-testid={`catalogue-capability-${capability.id}`}
      onClick={() => onActivate(capability)}
      className={cn(
        "w-full text-left px-4 py-3",
        "hover:bg-panelHi/60 transition-colors",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus/45",
        "flex items-start gap-3",
      )}
    >
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="text-style-label text-text">{capability.label}</span>
          {isRecentCapability(capability.since) && (
            <BadgeChip
              tone="brand"
              label="Новинка"
              title="Нещодавно додана можливість"
            />
          )}
          {capability.isQuickAction && (
            <BadgeChip
              tone="brand"
              label="У чаті"
              title="Є готовою кнопкою над полем чату"
            />
          )}
          {capabilityAsksConfirmation(capability) && (
            <BadgeChip
              tone="warning"
              label="Питає підтвердження"
              title="Перед виконанням Сержант перепитає"
            />
          )}
        </span>
        <span className="block text-style-body text-subtle mt-0.5">
          {capability.description}
        </span>
        <span className="mt-1 block text-style-label font-semibold text-text underline underline-offset-4">
          {capability.requiresInput
            ? messages.sergeant.previewDraft
            : messages.sergeant.previewSend}
        </span>
      </span>
    </button>
  );
}

function CapabilityLegend({ showNew }: { showNew: boolean }) {
  return (
    <div
      data-testid="catalogue-legend"
      className={cn(
        "mb-4 bg-panel rounded-panel px-3 py-2.5",
        "flex flex-wrap items-center gap-x-3 gap-y-2",
      )}
      aria-label="Що означають позначки"
    >
      <span className="text-style-caption font-semibold text-muted">
        Позначки:
      </span>
      <span className="inline-flex items-center gap-1.5 text-style-caption text-subtle">
        <BadgeChip tone="brand" label="У чаті" />
        готова кнопка над полем чату
      </span>
      <span className="inline-flex items-center gap-1.5 text-style-caption text-subtle">
        <BadgeChip tone="warning" label="Питає підтвердження" />
        Сержант перепитає перед виконанням
      </span>
      {showNew && (
        <span className="inline-flex items-center gap-1.5 text-style-caption text-subtle">
          <BadgeChip tone="brand" label="Новинка" />
          нещодавно додано
        </span>
      )}
    </div>
  );
}

interface BadgeChipProps {
  tone: "brand" | "warning";
  label: string;
  title?: string;
}

function BadgeChip({ tone, label, title }: BadgeChipProps) {
  const cls =
    tone === "warning" ? "text-danger-strong dark:text-danger" : "text-muted";
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 text-style-caption font-medium leading-none",
        cls,
      )}
    >
      {label}
    </span>
  );
}

// Re-export module order for tests / future deep-links.
export { CAPABILITY_MODULE_ORDER };
