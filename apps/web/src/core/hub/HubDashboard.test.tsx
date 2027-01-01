// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  FIRST_REAL_ENTRY_KEY,
  STORAGE_KEYS,
  VIBE_PICKS_KEY,
  type Rec,
  type User,
} from "@sergeant/shared";
import { ToastProvider } from "@shared/hooks/useToast";
import { RELEASES } from "../whatsNew";
import { __resetWhatsNewSessionForTesting } from "../whatsNew/useWhatsNew";
import { trackEvent } from "../observability/analytics";
vi.mock("../observability/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../observability/analytics")>()),
  trackEvent: vi.fn(),
}));
import { expandSingleCollapsedSection } from "../../test/helpers/collapsibleSection";

type TestRec = Rec & { actionHash?: string };

const mocks = vi.hoisted(() => ({
  dashboardFocus: {
    focus: null as TestRec | null,
    rest: [] as TestRec[],
    allRecs: [] as TestRec[],
    dismiss: vi.fn(),
  },
  digestFresh: false,
  checklistCalls: [] as (string | null)[],
  openHubModule: vi.fn(),
  openHubModuleWithAction: vi.fn(),
  openHubSettingsSection: vi.fn(),
  /**
   * Аргументи КОЖНОГО виклику `useCoachInsight`.
   *
   * Мок нижче раніше аргумент ковтав — і саме тому жоден веб-тест не міг
   * упіймати дрейф `enabled`. Рівно ця хвороба вже ловилась на мобілці
   * (PR #1187): зелена галочка, яка документує дефект замість падати на
   * ньому. Тут вона була й на вебі.
   */
  coachInsightCalls: [] as Array<{ enabled?: boolean } | undefined>,
  /** Витрати Фініка для купи «Закрито»; порожньо — як холодний кеш. */
  finykTxs: [] as Array<{ id: string; amount: number; time: number }>,
}));

vi.mock("@finyk/lib/lsStats", async (importOriginal) => {
  // Купа «Закрито» реальна; підміняємо лише витрати, решта контексту
  // (ліміти, виключення) — справжня з порожніх сховищ.
  const actual = await importOriginal<typeof import("@finyk/lib/lsStats")>();
  return {
    ...actual,
    readFinykStatsContext: () => ({
      ...actual.readFinykStatsContext(),
      txs: mocks.finykTxs,
    }),
  };
});

vi.mock("@shared/lib/modules/hubNav", async (importOriginal) => ({
  // Частковий мок ламався, щойно граф дашборда дотягнувся до `appPaths`
  // (`HUB_MODULE_IDS`) через AuthContext у `useAskAiQuota` (FUN-1, аудит
  // 2026-09) — тримаємо реальні експорти, підміняємо лише навігацію.
  ...(await importOriginal<typeof import("@shared/lib/modules/hubNav")>()),
  openHubModule: (...args: unknown[]) => mocks.openHubModule(...args),
  openHubModuleWithAction: (...args: unknown[]) =>
    mocks.openHubModuleWithAction(...args),
  openHubSettingsSection: (...args: unknown[]) =>
    mocks.openHubSettingsSection(...args),
}));

vi.mock("../insights/dashboardFocus", () => ({
  // `useNowItems` (вісь дії) імпортує ключ сховища звідси — без нього
  // мок кидає на імпорті.
  HUB_RECS_DISMISSED_KEY: "hub_recs_dismissed_v1",
  useDashboardFocus: () => mocks.dashboardFocus,
  TodayFocusCard: ({
    focus,
    onAction,
    onDismiss,
  }: {
    focus: TestRec | null;
    onAction: (module: string) => void;
    onDismiss: (id: string) => void;
  }) =>
    focus ? (
      <section data-testid="today-focus-card">
        <p>{focus.title}</p>
        <button type="button" onClick={() => onAction(focus.action)}>
          focus-action
        </button>
        <button type="button" onClick={() => onDismiss(focus.id)}>
          focus-dismiss
        </button>
      </section>
    ) : null,
}));

vi.mock("../insights/WeeklyDigestCard", () => ({
  hasLiveWeeklyDigest: () => mocks.digestFresh,
  WeeklyDigestCard: ({ onCollapse }: { onCollapse?: () => void }) => (
    <section data-testid="weekly-digest-card">
      <button type="button" onClick={onCollapse}>
        collapse-digest
      </button>
    </section>
  ),
}));

vi.mock("./dashboard/dashboardCards", () => ({
  StreakMilestoneTracker: () => null,
  AssistantAdviceCard: () => null,
  WeeklyDigestFooter: ({
    fresh,
    onExpand,
  }: {
    fresh: boolean;
    onExpand: () => void;
  }) => (
    <button
      type="button"
      data-testid="weekly-digest-footer"
      data-fresh={String(fresh)}
      onClick={onExpand}
    >
      weekly-digest-footer
    </button>
  ),
}));

vi.mock("../insights/useCoachInsight", () => ({
  useCoachInsight: (opts?: { enabled?: boolean }) => {
    mocks.coachInsightCalls.push(opts);
    return {
      insight: "coach insight",
      loading: false,
      error: null,
      refresh: vi.fn(),
    };
  },
}));

vi.mock("../insights/AssistantAdviceCard", () => ({
  AssistantAdviceCard: ({ insight }: { insight: string | null }) => (
    <section data-testid="assistant-advice-card">{insight}</section>
  ),
}));

vi.mock("../onboarding/FirstActionSheet", () => ({
  FirstActionHeroCard: ({ onDismiss }: { onDismiss: () => void }) => (
    <button type="button" onClick={onDismiss}>
      first-action-hero
    </button>
  ),
}));

// Спостерігаємо за вибором модуля, але перевіряємо справжні рядки й сигнали.
vi.mock("./now/useChecklistNow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./now/useChecklistNow")>();
  return {
    useChecklistNow: (...args: Parameters<typeof actual.useChecklistNow>) => {
      mocks.checklistCalls.push(args[0]);
      return actual.useChecklistNow(...args);
    },
  };
});

vi.mock("../onboarding/DailyNudge", () => ({
  DailyNudge: ({ onDismiss }: { onDismiss: () => void }) => (
    <button type="button" onClick={onDismiss}>
      daily-nudge
    </button>
  ),
}));

vi.mock("./dashboard/useMondayAutoDigest", () => ({
  useMondayAutoDigest: () => undefined,
}));

import { HubDashboard } from "./HubDashboard";

function renderDashboard({
  onOpenModule = vi.fn(),
  user = null,
}: {
  onOpenModule?: (module: string) => void;
  user?: User | null;
} = {}) {
  // Факти банку на хабі підписані на кеш стану синку Monobank
  // (`finykKeys.monoSyncState`), тож дашборд рендериться з провайдером.
  const result = render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ToastProvider>
          <HubDashboard user={user} onOpenModule={onOpenModule} />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...result, onOpenModule };
}

/** Signed-in user whose account was created `daysAgo` days ago. */
function userAged(daysAgo: number): User {
  return {
    id: "user-1",
    email: "test@example.com",
    name: "Test",
    image: null,
    emailVerified: true,
    createdAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  };
}

describe("HubDashboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T09:00:00+03:00"));
    localStorage.clear();
    // Past the FTUX gate: render `HubInsightsPanel` and the «Аналітика»
    // section (incl. `WeeklyDigestFooter`). Also suppresses
    // `ModuleChecklist`, whose «Фінік: Перші кроки» heading would
    // collide with the bento «Фінік» button under `getByRole`.
    localStorage.setItem("hub_first_real_entry_done_v1", "1");
    mocks.dashboardFocus.focus = null;
    mocks.dashboardFocus.rest = [];
    mocks.dashboardFocus.dismiss.mockClear();
    mocks.digestFresh = false;
    mocks.openHubModule.mockClear();
    mocks.openHubModuleWithAction.mockClear();
    mocks.openHubSettingsSection.mockClear();
    mocks.coachInsightCalls.length = 0;
    mocks.checklistCalls.length = 0;
    mocks.finykTxs = [];
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
  });

  it.each([0, 4])(
    "показ новин збігається з видимим рядком після %i попередніх днів",
    (days) => {
      const latest = RELEASES[0]!;
      vi.setSystemTime(new Date(latest.date + "T12:00:00+02:00"));
      __resetWhatsNewSessionForTesting();
      vi.mocked(trackEvent).mockClear();
      if (days) {
        localStorage.setItem("hub_session_days_v1", String(days));
        localStorage.setItem("hub_last_active_date_v1", "2025-01-01");
      }
      renderDashboard();
      expect(!!screen.queryByText(latest.title)).toBe(days > 0);
      expect(
        vi
          .mocked(trackEvent)
          .mock.calls.filter(([evt]) => evt === "whats_new_shown"),
      ).toHaveLength(days > 0 ? 1 : 0);
    },
  );
  it("keeps the pre-FTUX dashboard focused on first-entry guidance", () => {
    localStorage.removeItem(FIRST_REAL_ENTRY_KEY);

    renderDashboard();

    // Single-hero rule (S3.5): pre-FTUX (no real entry) `ModuleChecklist`
    // is suppressed — `FirstActionHeroCard` / `TodayFocusCard` is the
    // sole next-steps surface and the bento module grid handles ad-hoc
    // entry points. Stacking the checklist on top would split user
    // attention into two competing «do these N steps» surfaces.
    expect(screen.queryByTestId("today-focus-card")).toBeNull();
    expect(mocks.checklistCalls.at(-1)).toBeNull();
    expect(screen.queryByTestId("assistant-advice-card")).toBeNull();
    expect(screen.queryByTestId("weekly-digest-footer")).toBeNull();
  });

  it.each([
    ["nutrition", "nutrition"],
    ["fizruk", null],
  ] as const)(
    "єдиний %s після запису їжі потребує власного запису",
    (moduleId, expected) => {
      localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify([moduleId]));
      localStorage.setItem(
        "nutrition_log_v1",
        JSON.stringify({
          "2026-04-28": { meals: [{ id: "m1", name: "Омлет" }] },
        }),
      );
      renderDashboard({ user: userAged(2) });
      expect(mocks.checklistCalls.at(-1)).toBe(expected);
    },
  );

  it("після першого омлету немає пропозиції налаштувати Фінік", () => {
    localStorage.setItem(
      VIBE_PICKS_KEY,
      JSON.stringify(["finyk", "nutrition"]),
    );
    localStorage.setItem(
      "nutrition_log_v1",
      JSON.stringify({
        "2026-04-28": { meals: [{ id: "m1", name: "Омлет" }] },
      }),
    );
    renderDashboard({ user: userAged(2) });
    expect(mocks.checklistCalls.at(-1)).toBeNull();
  });

  it.each([
    [["finyk"], ["add_expense", "set_budget", "connect_bank"]],
    [["finyk", "nutrition"], []],
  ])(
    "лише надходження з модулями %j не відкриває Аналіз",
    (modules, expected) => {
      localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(modules));
      localStorage.setItem(
        "finyk_tx_cache",
        JSON.stringify({ transactions: [{ id: "i1", amount: 1200 }] }),
      );
      mocks.finykTxs = [{ id: "i1", amount: 1200, time: Date.now() }];
      renderDashboard({ user: userAged(2) });
      expect(
        screen
          .queryAllByTestId("checklist-now-row")
          .map((row) => row.dataset["stepId"]),
      ).toEqual(expected);
    },
  );

  it("renders module checklist post-FTUX within first week (single-hero S3.5)", () => {
    // Past the FTUX gate (default beforeEach state): `hasRealEntry` true,
    // `firstActionVisible` false, `sessionDays <= 7`. The checklist now
    // takes over as the post-celebration guide toward 2nd/3rd entry.
    localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(["finyk"]));
    localStorage.setItem(
      "finyk_manual_expenses_v1",
      JSON.stringify([{ id: "e1", amount: 12 }]),
    );
    mocks.finykTxs = [{ id: "e1", amount: -1200, time: Date.now() }];

    renderDashboard();

    expect(mocks.checklistCalls.at(-1)).toBe("finyk");
  });

  it("hides the checklist for an established account on a fresh device", () => {
    // Regression: `sessionDays` lives in localStorage, so a reinstall or a
    // second browser restarted it at 1 and resurrected «Перші кроки» for
    // users who had been running Фінік for months. The FTUX window is now
    // anchored to the server-stamped account age instead.
    localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(["finyk"]));
    localStorage.setItem(
      "finyk_manual_expenses_v1",
      JSON.stringify([{ id: "e1", amount: 12 }]),
    );
    mocks.finykTxs = [{ id: "e1", amount: -1200, time: Date.now() }];

    renderDashboard({ user: userAged(200) });

    expect(mocks.checklistCalls.at(-1)).toBeNull();
  });

  it("still shows the checklist for a genuinely new account", () => {
    localStorage.setItem(VIBE_PICKS_KEY, JSON.stringify(["finyk"]));
    localStorage.setItem(
      "finyk_manual_expenses_v1",
      JSON.stringify([{ id: "e1", amount: 12 }]),
    );
    mocks.finykTxs = [{ id: "e1", amount: -1200, time: Date.now() }];

    renderDashboard({ user: userAged(2) });

    expect(mocks.checklistCalls.at(-1)).toBe("finyk");
  });

  it("shows the weekly digest footer and expands the report summary inline", () => {
    // UX-feedback 2026-05-13: footer is always rendered (regardless of day
    // or `digestFresh`) so users always have a 1-tap entry into the
    // weekly digest. Empty/fresh state is reflected by `data-fresh`.
    vi.setSystemTime(new Date("2026-04-28T09:00:00+03:00"));
    mocks.digestFresh = false;

    renderDashboard();

    expect(screen.getByTestId("weekly-digest-footer")).toHaveAttribute(
      "data-fresh",
      "false",
    );

    fireEvent.click(screen.getByTestId("weekly-digest-footer"));

    expect(screen.getByTestId("weekly-digest-card")).toBeInTheDocument();
  });

  it("renders the weekly digest footer mid-week regardless of digest freshness", () => {
    // 2026-04-29 is a Wednesday — pre-change this hid the footer unless a
    // live digest existed (UX feedback: users couldn't find the report
    // mid-week). Footer is now always present; the `data-fresh` flag
    // still reflects whether a live digest is available.
    renderDashboard();
    expect(screen.getByTestId("weekly-digest-footer")).toHaveAttribute(
      "data-fresh",
      "false",
    );

    cleanup();
    mocks.digestFresh = true;
    renderDashboard();

    expect(screen.getByTestId("weekly-digest-footer")).toHaveAttribute(
      "data-fresh",
      "true",
    );
  });
  // ── PR-A1, залишок ─────────────────────────────────────────────────
  // Юніт на `shouldFetchCoachInsight` перевіряє лише чистий предикат.
  // Ці два піни перевіряють ПРОВОДКУ: що справжня розгорнутість секції
  // (localStorage + `onOpenChange` у `CollapsibleSection`) доходить до
  // хука через `HubDashboard`. Саме проводка тут і була відсутня.
  it("не палить AI-квоту коуча, поки блок «Що зараз важливо» згорнутий", () => {
    renderDashboard();

    // Секція монтується згорнутою (рішення «Тихо»), тож це не крайній
    // випадок, а звичайний вхід на хаб.
    expect(mocks.coachInsightCalls.length).toBeGreaterThan(0);
    expect(mocks.coachInsightCalls.every((c) => c?.enabled === false)).toBe(
      true,
    );
  });

  it("вмикає запит коуча, коли людина розгорнула блок", () => {
    const { container } = renderDashboard();

    expandSingleCollapsedSection(container);

    // Останній виклик — уже після розгортання.
    expect(mocks.coachInsightCalls.at(-1)?.enabled).toBe(true);
  });
  it("гейт коуча правильний уже на ПЕРШОМУ рендері, коли секція збережена розгорнутою", () => {
    // Пін на ініціалізацію стану зі сховища. Раніше батько стартував із
    // `false` і чекав на ефект секції, тож ПЕРШИЙ виклик хука завжди йшов
    // із `enabled: false`, навіть коли людина лишила блок розгорнутим.
    // Один зайвий прохід рендера на кожному вході в хаб — і гейт, який
    // тактом пізніше.
    localStorage.setItem("sergeant:hub.insights.open", "true");

    renderDashboard();

    expect(mocks.coachInsightCalls[0]?.enabled).toBe(true);
  });
});

// Вісь дії — спека `docs/work/specs/hub-action-axis.md`. Купи РЕАЛЬНІ (храповик
// `vi.mock` цього файлу вже на межі): на порожніх кешах «Зараз» показує
// порожній рядок, «Закрито» не рендериться. Їхню логіку покривають власні
// тести (`now/*.test.ts*`), тут — розкладка.
describe("HubDashboard — вісь дії", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T09:00:00+03:00"));
    localStorage.clear();
    localStorage.setItem("hub_first_real_entry_done_v1", "1");
    localStorage.setItem(
      VIBE_PICKS_KEY,
      JSON.stringify(["finyk", "fizruk", "routine", "nutrition"]),
    );
    mocks.dashboardFocus.focus = null;
    mocks.dashboardFocus.rest = [];
    mocks.dashboardFocus.allRecs = [];
    mocks.finykTxs = [];
    mocks.openHubModule.mockClear();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
  });

  it("з реальним записом: панель модулів, купа «Зараз», купа «Закрито»; сітки немає", () => {
    renderDashboard();
    expect(screen.getByTestId("module-panel")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Зараз" })).toBeInTheDocument();
    expect(screen.getByTestId("now-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("today-focus-card")).toBeNull();
    // Акордеон під віссю — лише порада й звіт.
    expect(
      screen.getByText("Порада Сержанта і звіт тижня"),
    ).toBeInTheDocument();
  });

  it("тап по рядку панелі відкриває модуль із джерелом module_rail", () => {
    renderDashboard();
    fireEvent.click(
      screen.getByRole("button", { name: "Перейти до модуля Фізрук" }),
    );
    expect(mocks.openHubModule).toHaveBeenCalledWith(
      "fizruk",
      undefined,
      "module_rail",
    );
  });

  it("новачок без запису: лише перші справи, без нулів, панелі й куп", () => {
    localStorage.removeItem(FIRST_REAL_ENTRY_KEY);
    localStorage.removeItem("hub_first_real_entry_done_v1");
    renderDashboard();
    expect(
      screen.getByRole("button", { name: "first-action-hero" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("module-panel")).toBeNull();
    expect(screen.queryByText(/Витрати сьогодні/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Зараз" })).toBeNull();
    expect(screen.queryByTestId("now-empty")).toBeNull();
  });

  // Рішення власника 2026-11-17 (питання хвилі 4): `SoftAuthPromptCard`
  // знято, її текст несе банер локальних даних. Колись картка діставала
  // аноніма без жодного запису на 3-й день FTUX, коли банер мовчить
  // («Синхронізація записів» без записів). Дашборд сам входу не пропонує:
  // заклик один, у банері (`HubMainContent`).
  it("анонім у FTUX за колишнім порогом soft-auth: дашборд не кличе увійти", () => {
    localStorage.removeItem(FIRST_REAL_ENTRY_KEY);
    localStorage.removeItem("hub_first_real_entry_done_v1");
    localStorage.setItem("hub_session_days_v1", "5");
    renderDashboard({ user: null });
    expect(screen.queryByText("Синхронізація записів")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Створити акаунт" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Увійти" })).toBeNull();
  });

  describe("«Закрито» бачить усі активні рекомендації, а не лише показані", () => {
    // Баг: купа отримувала `[focus, ...rest]` — рекомендації ПІСЛЯ фільтра
    // відкинутих. Сховав картку `budget_over_*` («✕»), і рядок «Витрати»
    // казав «закрито» поруч із реально перевищеним лімітом.
    const OVER = {
      id: "budget_over_food",
      module: "finyk",
      priority: 90,
      icon: "alert",
      title: "Продукти: перевищено на 62%",
      body: "",
      action: "finyk",
    } as TestRec;

    beforeEach(() => {
      // Суми — у копійках: 250 ₴ за годину до «зараз».
      mocks.finykTxs = [
        { id: "t1", amount: -25000, time: Date.now() - 3_600_000 },
      ];
    });

    it("без перевищення витрати сьогодні закриті", () => {
      renderDashboard();
      expect(screen.getByTestId("closed-row")).toHaveTextContent("Витрати");
    });

    it("сховане перевищення лишає витрати незакритими", () => {
      // Картку сховали: у `focus`/`rest` її вже немає, але вона активна.
      mocks.dashboardFocus.allRecs = [OVER];
      renderDashboard();
      expect(screen.queryByTestId("closed-row")).toBeNull();
    });
  });

  it("збережений застарілий calmMode ігнорується: порада й звіт лишаються", () => {
    localStorage.setItem(
      STORAGE_KEYS.HUB_PREFS,
      JSON.stringify({ calmMode: true }),
    );
    renderDashboard();
    expect(screen.getByTestId("now-empty")).toBeInTheDocument();
    expect(
      screen.getByText("Порада Сержанта і звіт тижня"),
    ).toBeInTheDocument();
  });
});
