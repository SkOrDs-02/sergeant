// @vitest-environment jsdom
/**
 * Last validated: 2026-08-04
 * Status: Active
 *
 * Integration tests for the Fizruk `Dashboard` page — over-mocking
 * refactor.
 *
 * The previous version stubbed all 11 hooks `Dashboard` wires up
 * (`useExerciseCatalog`, `useWorkouts`, `useRecovery`,
 * `useWorkoutTemplates`, `useMonthlyPlan`, `useMeasurements`,
 * `useRestDayOverdueInsight`, `usePrPendingInsight`, `usePrLatest`,
 * `useActiveFizrukWorkout`, `useAuth`) plus its real children to
 * `data-testid` divs, and asserted only "mounts without crashing" /
 * testid-presence — none of it protected the props contract between
 * `Dashboard` and its children.
 *
 * All 11 hooks turn out to be pure — SQLite-warm-cache readers (never
 * booted here; empty until `useFizrukSqliteReadBoot` runs from the
 * `FizrukApp` shell, out of scope for a page-level test) or plain
 * `localStorage`/pure-selector hooks — with **no network calls and no
 * heavy browser API**, so none of them need mocking: this file renders
 * them for real, plus the real `HeroCard`/`RecentWorkoutsSection`/
 * `PrBadge` children, wired to a real `AuthProvider`/`ApiClientProvider`
 * and a real MSW `/api/v1/me` transport (the only network call in the
 * render tree). `HeroCard`'s old streak/week sibling — a three-tile strip
 * rendered below it — is gone (спека `fizruk-hero-recovery-bars.md`
 * рішення 3): that readout moved into the hero's own kicker.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import type { ComponentProps } from "react";
import { act, render, screen } from "@testing-library/react";
import { formatKyivNominativeDate } from "@shared/lib/time/greeting";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { meFixtures } from "@sergeant/shared";
import { ApiClientProvider } from "@sergeant/api-client/react";
import { apiClient } from "@shared/api";
import { AuthProvider } from "../../../core/auth/AuthContext";
import { server } from "../../../test/msw/server";

import { BUILTIN_PROGRAMS } from "@sergeant/fizruk-domain";
import { Dashboard } from "./Dashboard";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../lib/sqliteReader";

// `useResolveActiveWorkout` читає тости (undo після «Викинути»), а тест без
// ToastProvider.
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

const mockNavigate = vi.fn();
// Типізовано САМИМ пропсовим типом сторінки, а не виведено з літерала:
// `Partial<typeof defaultProps>` звужував перекриття до тих ключів, що тут
// перелічені, тож новий опційний проп не можна було передати в
// `renderDashboard` взагалі — помилка типу, а не пропущений кейс.
const defaultProps: ComponentProps<typeof Dashboard> = {
  onOpenPrograms: vi.fn(),
  activeProgram: null,
  todaySession: null,
  onStartProgramWorkout: vi.fn(),
  onNavigate: mockNavigate,
};

function meUnauthenticatedHandler() {
  return http.get("*/api/v1/me", () =>
    HttpResponse.json({ error: "Unauthorized" }, { status: 401 }),
  );
}

function meAuthenticatedHandler() {
  return http.get("*/api/v1/me", () => HttpResponse.json(meFixtures.minimal));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  server.use(meUnauthenticatedHandler());
  // Only fake `Date` — faking timers wholesale stalls MSW/React Query's
  // real `setTimeout`-based microtask scheduling and hangs every
  // `findBy*`/`waitFor` in this file.
  vi.useFakeTimers({ toFake: ["Date"] });
  // 09:00 Kyiv → morning greeting.
  vi.setSystemTime(new Date("2026-06-04T09:00:00+03:00"));
});

afterEach(() => {
  clearFizrukSqliteCache();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function renderDashboard(
  props: Partial<ComponentProps<typeof Dashboard>> = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>
        <AuthProvider>
          <Dashboard {...defaultProps} {...props} />
        </AuthProvider>
      </ApiClientProvider>
    </QueryClientProvider>,
  );
}

describe("Dashboard — guest, no data (real hooks + real children)", () => {
  it("drops the old week's workout count without editing workouts", async () => {
    vi.setSystemTime(new Date("2026-10-18T12:00:00Z"));
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "w",
          startedAt: "2026-10-18T09:00:00Z",
          endedAt: "2026-10-18T10:00:00Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
    });
    renderDashboard();
    const kicker = await screen.findByText(
      new RegExp(`${formatKyivNominativeDate()}.*1 тренування`),
    );
    act(() => {
      vi.setSystemTime(new Date("2026-10-19T08:00:00Z"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(kicker).not.toHaveTextContent("1 тренування");
  });
  it("refreshes the date after waking on the next Kyiv day", async () => {
    renderDashboard();
    expect(
      await screen.findByText(formatKyivNominativeDate()),
    ).toBeInTheDocument();
    act(() => {
      vi.setSystemTime(new Date("2026-06-05T09:00:00+03:00"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByText(formatKyivNominativeDate())).toBeInTheDocument();
  });
  it("renders the real HeroCard empty state with the date+streak kicker", async () => {
    renderDashboard();

    // Real sr-only page heading (not a stubbed testid).
    expect(
      await screen.findByRole("heading", { name: "Огляд", hidden: true }),
    ).toBeInTheDocument();

    // Real `HeroCard` in its "empty" state (no templates, no active
    // workout, no plan session) renders the kicker and the "no templates yet"
    // copy. With no streak and no workouts the kicker is the date alone:
    // zeros («серія 0 тижн. · 0 тренувань») are not shown on first run.
    expect(screen.queryByText(/серія/)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 тренувань/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Створити шаблон" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "До програм" }),
    ).toBeInTheDocument();
  });

  it("renders the hero body-empty message for a guest with no training history (рішення 1)", async () => {
    renderDashboard();
    expect(
      await screen.findByText(/Історії тренувань ще немає/),
    ).toBeInTheDocument();
  });

  it("does not render RecentWorkoutsSection when there are no completed workouts", async () => {
    renderDashboard();
    await screen.findByRole("button", { name: "Створити шаблон" });
    expect(
      screen.queryByRole("heading", { name: "Останні тренування" }),
    ).not.toBeInTheDocument();
  });

  it("CTA шаблонів веде на власний маршрут і НЕ пише прапорець у sessionStorage", async () => {
    // PR-Z8. Перевірка навмисно тримає обидві половини: і куди ведемо, і
    // що сховище лишається чистим. Сама лише перша половина пройшла б і
    // тоді, коли б запис прапорця забули прибрати, — а це саме той
    // безадресний вхід, задля зняття якого правка й робилась.
    const user = userEvent.setup();
    renderDashboard();
    await user.click(
      await screen.findByRole("button", { name: "Створити шаблон" }),
    );
    expect(mockNavigate).toHaveBeenCalledWith("templates");
    expect(window.sessionStorage.getItem("fizruk_workouts_mode")).toBeNull();
  });

  it("порожній план БЕЗ `onRequestStart` лишає стару пару кнопок", () => {
    // Парний до наступного: нова головна кнопка з'являється САМЕ від пропа.
    renderDashboard();
    expect(
      screen.queryByRole("button", { name: "Швидкий старт" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Почати тренування" }),
    ).not.toBeInTheDocument();
  });

  it("порожній Огляд: «Почати тренування» замість «Швидкого старту», тап лише просить аркуш", async () => {
    // Рішення власника 2026-11-29: порожньої сесії в один тап немає ніде.
    // Кнопка не створює тренування, а віддає хосту запит відкрити аркуш
    // вибору способу старту (канон §3).
    const user = userEvent.setup();
    const onRequestStart = vi.fn();
    const onStartProgramWorkout = vi.fn();
    renderDashboard({ onRequestStart, onStartProgramWorkout });

    expect(
      screen.queryByRole("button", { name: "Швидкий старт" }),
    ).not.toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", { name: "Почати тренування" }),
    );
    expect(onRequestStart).toHaveBeenCalledTimes(1);
    expect(onStartProgramWorkout).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith(
      expect.stringMatching(/^workout\//),
    );

    // Шлях до шаблонів не зник, а опустився на щабель нижче.
    expect(
      screen.getByRole("button", { name: /створити шаблон/i }),
    ).toBeInTheDocument();
  });
});

describe("Dashboard — signed-in visitor before hydration", () => {
  // Перевернуто 2026-09-14 (PR-Z9). Тест стверджував, що скелетон стоїть
  // «поки `workoutsLoaded`/`templatesLoaded` false», і власним коментарем
  // пояснював, що в цьому дереві `useFizrukSqliteReadBoot` НЕМАЄ взагалі —
  // тобто пінив стан, з якого немає виходу: без бута прапорці не стануть
  // `true` ніколи, і скелетон вічний. Те саме ставалось у продакшні, коли
  // бут падав (`getSqliteDb()` перекидає помилку, поруч `migrateFizruk`).
  //
  // Новий контракт: скелетон тримається на «бут ЗАРАЗ у польоті». Коли
  // бута немає — як у цьому дереві — малюється вміст, а не очікування.
  it("без бута читання малює вміст, а не вічний скелетон", async () => {
    server.use(meAuthenticatedHandler());
    renderDashboard();

    // Той самий якір, що й у сусідніх кейсах цього файлу: заголовок
    // сторінки з'являється лише коли рендериться справжнє тіло, не скелетон.
    expect(
      await screen.findByRole("heading", { name: "Огляд", hidden: true }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Завантаження дашборду" }),
    ).not.toBeInTheDocument();
  });
});

describe("Dashboard — активна програма в день без розкладу (П-11, OD-32)", () => {
  const ss = BUILTIN_PROGRAMS.find((p) => p.id === "starting_strength")!;

  it("hero каже «Сьогодні відпочинок», називає наступну сесію, старт другорядний", async () => {
    // 2026-06-04 — четвер; «Лінійна прогресія» тренує Пн/Ср/Пт.
    const user = userEvent.setup();
    const onStartProgramWorkout = vi.fn();
    renderDashboard({
      activeProgram: ss,
      todaySession: null,
      // Курсор (`useTrainingProgram`): наступна сесія — слот 0, завтра.
      restSession: {
        sessionKey: "ss_a",
        name: "Workout A",
        slot: 0,
        daysFromNow: 1,
        doneToday: false,
      },
      onStartProgramWorkout,
    });
    expect(
      await screen.findByRole("heading", { name: "Сьогодні відпочинок" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Наступна: Workout A · завтра · 3 вправи"),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Почати зараз: Workout A" }),
    );
    expect(onStartProgramWorkout).toHaveBeenCalledWith(
      ss.sessions["ss_a"],
      ss,
      0,
    );
  });

  it("закритий сьогодні день програми каже про це, а не «відпочинок» (П-10)", async () => {
    renderDashboard({
      activeProgram: ss,
      todaySession: null,
      restSession: {
        sessionKey: "ss_b",
        name: "Workout B",
        slot: 1,
        daysFromNow: 2,
        doneToday: true,
      },
    });
    expect(
      await screen.findByRole("heading", {
        name: "Сесію програми сьогодні закрито",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Наступна: Workout B · за 2 дні · 3 вправи"),
    ).toBeInTheDocument();
  });

  it("у день тренування за розкладом лишається звичайний старт", async () => {
    renderDashboard({
      activeProgram: ss,
      todaySession: { sessionKey: "ss_b", name: "Workout B", slot: 1 },
    });
    expect(
      await screen.findByRole("button", {
        name: "Почати тренування: Workout B",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Сьогодні відпочинок" }),
    ).not.toBeInTheDocument();
  });
});
