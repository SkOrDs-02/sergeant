/** @vitest-environment jsdom */
import { StrictMode, useEffect, type ReactNode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface MigrateOptions {
  onTransferStart?: () => void;
  probeOnly?: boolean;
}
const migrate = vi.fn<
  (options?: MigrateOptions) => Promise<{
    migratedRows: number;
    sourceRows?: number;
    transferPending?: true;
  }>
>();
const openProfilePartition = vi.hoisted(() =>
  vi.fn<(userId: string) => Promise<void>>(),
);
const success = vi.fn();
const warning = vi.fn();
const runFastPath = vi.hoisted(() =>
  vi.fn<(userId: string) => Promise<void>>(),
);
const bootSyncForUser = vi.hoisted(() =>
  vi.fn<
    (userId: string, options?: { switchPartition?: boolean }) => Promise<void>
  >(),
);

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "user-1" },
    status: "authenticated",
  }),
}));
vi.mock("./anonymousDataMigration.js", () => ({
  migrateAnonymousDataToProfile: (_userId: string, options?: MigrateOptions) =>
    migrate(options),
}));
// Перемикання партиції, ремонт черги й boot синку живуть в `anonGateSync`
// (його порядок і single-flight покриває `anonGateSync.test.ts`); тут лише
// контракт гейта навколо них.
vi.mock("./anonGateSync", () => ({
  runFastPath,
  bootSyncForUser,
  openProfilePartition,
}));
const captureException = vi.hoisted(() => vi.fn());
vi.mock("../observability/sentry", () => ({ captureException }));
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ success, warning }),
}));

import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../syncEngine/initialPullState";
import {
  ANON_PARTITION_STATE_KEY,
  __resetAnonPartitionStateForTests,
  markAnonPartitionCleanIfUnchanged,
  markAnonPartitionDirty,
} from "./anonPartitionState";
import {
  AnonymousDataMigrationProvider,
  PROBE_GRACE_MS,
  useAnonymousDataMigrationReady,
  __resetAnonymousMigrationSingleFlightForTests,
} from "./AnonymousDataMigrationProvider";

function renderAt(path: string, children: ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AnonymousDataMigrationProvider>
        {children}
      </AnonymousDataMigrationProvider>
    </MemoryRouter>,
  );
}

describe("AnonymousDataMigrationProvider", () => {
  beforeEach(() => {
    migrate.mockReset();
    success.mockReset();
    warning.mockReset();
    runFastPath.mockReset();
    runFastPath.mockResolvedValue(undefined);
    bootSyncForUser.mockReset();
    bootSyncForUser.mockResolvedValue(undefined);
    openProfilePartition.mockReset();
    openProfilePartition.mockResolvedValue(undefined);
    __resetInitialPullStateForTests();
    captureException.mockClear();
    localStorage.clear();
    // Виміри живуть окремо від позначок: без clearMeasures вимір
    // `anon-gate:fast-path` з попереднього тесту дає зайвий запис.
    performance.clearMarks();
    performance.clearMeasures();
    __resetAnonPartitionStateForTests();
    __resetAnonymousMigrationSingleFlightForTests();
  });

  describe("fast path (CLEAN)", () => {
    function setClean(): void {
      expect(markAnonPartitionCleanIfUnchanged(null)).toBe(true);
    }

    it("renders children after runFastPath resolves, without probing the full migration", async () => {
      setClean();
      renderAt("/", <p>app</p>);
      expect(await screen.findByText("app")).toBeTruthy();
      expect(runFastPath).toHaveBeenCalledWith("user-1");
      expect(migrate).not.toHaveBeenCalled();
      expect(success).not.toHaveBeenCalled();
      // Позначку ставить пасивний ефект після коміту, і текст у DOM може
      // з'явитись раніше за нього, тож чекаємо саме на позначку.
      await waitFor(() =>
        expect(
          performance.getEntriesByName("anon-gate:children-rendered"),
        ).toHaveLength(1),
      );
      expect(performance.getEntriesByName("anon-gate:fast-path")).toHaveLength(
        1,
      );
    });

    it("keeps children and the ready flag back until runFastPath resolves, showing the hub skeleton instead of the panel", async () => {
      setClean();
      let release!: () => void;
      runFastPath.mockImplementation(
        () => new Promise<void>((done) => (release = done)),
      );
      const seen: boolean[] = [];
      function Probe() {
        seen.push(useAnonymousDataMigrationReady());
        return <p>app</p>;
      }
      renderAt("/", <Probe />);
      // Довше за PROBE_GRACE_MS: панелі «Завантаження…» з`являтись не мусить.
      await act(async () => {
        await new Promise((r) => setTimeout(r, PROBE_GRACE_MS + 100));
      });
      expect(screen.queryByText("app")).not.toBeInTheDocument();
      expect(seen).toEqual([]);
      // Скелетон хабу є, панелі переносу (`<main><section><p role=status>`) нема.
      expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
      expect(document.querySelector("main section [role='status']")).toBeNull();
      expect(
        performance.getEntriesByName("anon-gate:children-rendered"),
      ).toHaveLength(0);
      await act(async () => {
        release();
        await Promise.resolve();
      });
      expect(await screen.findByText("app")).toBeTruthy();
      expect(seen.every(Boolean)).toBe(true);
      await waitFor(() =>
        expect(
          performance.getEntriesByName("anon-gate:children-rendered"),
        ).toHaveLength(1),
      );
    });

    it("falls back to the full probe when the fast path (partition switch) fails", async () => {
      setClean();
      runFastPath.mockRejectedValueOnce(new Error("opfs"));
      migrate.mockResolvedValue({ migratedRows: 0 });
      renderAt("/", <p>app</p>);
      expect(await screen.findByText("app")).toBeTruthy();
      expect(migrate).toHaveBeenCalledTimes(1);
      // Повний шлях після фолбека сам піднімає синк (з перемиканням).
      await waitFor(() =>
        expect(bootSyncForUser).toHaveBeenCalledWith("user-1"),
      );
    });

    it("renders children under StrictMode on the fast path without running the full probe", async () => {
      setClean();
      render(
        <StrictMode>
          <MemoryRouter initialEntries={["/"]}>
            <AnonymousDataMigrationProvider>
              <p>app</p>
            </AnonymousDataMigrationProvider>
          </MemoryRouter>
        </StrictMode>,
      );
      expect(await screen.findByText("app")).toBeTruthy();
      expect(runFastPath).toHaveBeenCalledWith("user-1");
      expect(migrate).not.toHaveBeenCalled();
      // Boot синку швидкого шляху їде всередині `runFastPath`, не з гейта.
      expect(bootSyncForUser).not.toHaveBeenCalled();
    });

    it("a write after render turns the NEXT mount into the full path", async () => {
      setClean();
      const first = renderAt("/", <p>app</p>);
      await first.findByText("app");
      markAnonPartitionDirty();
      first.unmount();
      migrate.mockResolvedValue({ migratedRows: 0 });
      renderAt("/", <p>app2</p>);
      await screen.findByText("app2");
      expect(migrate).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        "a stale CLEAN (older than 7 days)",
        () => {
          const at = Date.now() - 8 * 24 * 60 * 60 * 1000;
          localStorage.setItem(ANON_PARTITION_STATE_KEY, `clean:${at}:n`);
        },
      ],
      [
        "a corrupted value",
        () => {
          localStorage.setItem(ANON_PARTITION_STATE_KEY, "clean:oops");
        },
      ],
      [
        "a CLEAN dated in the future",
        () => {
          localStorage.setItem(
            ANON_PARTITION_STATE_KEY,
            `clean:${Date.now() + 60_000}:n`,
          );
        },
      ],
    ])("falls back to the full probe for %s", async (_name, arrange) => {
      arrange();
      migrate.mockResolvedValue({ migratedRows: 0 });
      renderAt("/", <p>app</p>);
      await screen.findByText("app");
      expect(migrate).toHaveBeenCalledTimes(1);
      expect(runFastPath).not.toHaveBeenCalled();
    });
  });

  it("reports a stale CLEAN token that led to the full path when rows are found", async () => {
    const at = Date.now() - 8 * 24 * 60 * 60 * 1000;
    localStorage.setItem(ANON_PARTITION_STATE_KEY, `clean:${at}:n`);
    migrate.mockResolvedValue({ migratedRows: 2, sourceRows: 2 });
    renderAt("/", <p>app</p>);
    await screen.findByText("app");
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(captureException.mock.calls[0]?.[1]).toMatchObject({
      tags: { area: "anon-gate", shadow: "stale-clean" },
    });
  });

  it("stays silent on the full path when the stale CLEAN found no rows", async () => {
    const at = Date.now() - 8 * 24 * 60 * 60 * 1000;
    localStorage.setItem(ANON_PARTITION_STATE_KEY, `clean:${at}:n`);
    migrate.mockResolvedValue({ migratedRows: 0, sourceRows: 0 });
    renderAt("/", <p>app</p>);
    await screen.findByText("app");
    expect(captureException).not.toHaveBeenCalled();
  });

  it.each([
    ["UNKNOWN", () => {}],
    ["DIRTY", () => markAnonPartitionDirty()],
  ])("%s: runs the full probe and blocks children", async (_name, arrange) => {
    arrange();
    let resolve!: (value: { migratedRows: number }) => void;
    migrate.mockImplementation(() => new Promise((done) => (resolve = done)));
    renderAt("/", <p>app</p>);
    expect(screen.queryByText("app")).not.toBeInTheDocument();
    expect(migrate).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve({ migratedRows: 0 });
      await Promise.resolve();
    });
    await screen.findByText("app");
    expect(
      performance.getEntriesByName("anon-gate:probe-skipped"),
    ).toHaveLength(0);
    expect(runFastPath).not.toHaveBeenCalled();
  });

  it("blocks module children and runs one migration under StrictMode", async () => {
    let resolve!: (value: { migratedRows: number }) => void;
    migrate.mockImplementation((options) => {
      // Розвідка знайшла рядки — саме з цієї миті гейт має право показати
      // «Переносимо дані…». Без сигналу панель лишається прихованою.
      options?.onTransferStart?.();
      return new Promise((done) => (resolve = done));
    });
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/"]}>
          <AnonymousDataMigrationProvider>
            <div>module content</div>
          </AnonymousDataMigrationProvider>
        </MemoryRouter>
      </StrictMode>,
    );

    expect(screen.queryByText("module content")).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(migrate).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve({ migratedRows: 2 });
      await Promise.resolve();
    });
    await screen.findByText("module content");
    expect(success).toHaveBeenCalledTimes(1);
  });

  // Регресія: гейт монтується на КОЖНОМУ старті авторизованої сесії, і раніше
  // повноекранне «Переносимо дані в профіль…» показувалось увесь час роботи
  // переносу — включно з найчастішим випадком, коли переносити нема чого.
  // Після будь-якого перезавантаження (у тому числі автоматичного з
  // `chunkReload`) користувач бачив тривожний текст без жодного перенесення.
  it("keeps the migration panel hidden while probing finds nothing to migrate", async () => {
    let resolve!: (value: { migratedRows: number }) => void;
    // Розвідка триває, але `onTransferStart` не викликано — рядків немає.
    migrate.mockReturnValue(new Promise((done) => (resolve = done)));
    renderAt("/", <div>module content</div>);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Переносимо дані в профіль/),
    ).not.toBeInTheDocument();
    // Діти при цьому лишаються заблокованими: партиція SQLite зараз анонімна.
    expect(screen.queryByText("module content")).not.toBeInTheDocument();

    await act(async () => {
      resolve({ migratedRows: 0 });
      await Promise.resolve();
    });
    await screen.findByText("module content");
    expect(success).not.toHaveBeenCalled();
  });

  // Зворотний бік того ж рішення: якщо розвідка справді підвисла, порожній
  // екран не має виглядати як зависання.
  it("falls back to showing the panel when probing outlives the grace window", async () => {
    migrate.mockReturnValue(new Promise(() => {}));
    renderAt("/", <div>module content</div>);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    // Чекаємо сам таймер, а не вікно опитування. `findBy*` тут програвав
    // перегони на завантаженій машині: коли цикл подій блокується довше за
    // секунду, grace-таймер гейта й 1-секундний тайм-аут `waitFor`
    // стають готові в одній і тій самій фазі. `setProbeGraceElapsed` відпрацьовує
    // першим, але рендер React йде окремим завданням через MessageChannel,
    // тож тайм-аут встигає спрацювати раніше, ніж панель потрапить у DOM.
    // Власний таймер з пізнішим терміном такого порядку не має: він
    // гарантовано йде після grace-таймера, а `act` дочекується рендеру.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, PROBE_GRACE_MS + 50));
    });
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  // Регресія ux-01 (аудит 2026-10-01): коли розвідка затяглась і панель
  // з'явилась лише через grace-таймер, `onTransferStart` не було — тобто
  // перенос не почався, і текст про нього був би хибним.
  it("shows a neutral loading text, not the transfer text, when the panel appears only via the grace timer", async () => {
    migrate.mockReturnValue(new Promise(() => {}));
    renderAt("/", <div>module content</div>);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, PROBE_GRACE_MS + 50));
    });

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Завантаження…");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(
      screen.queryByText(/Переношу дані в профіль/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("module content")).not.toBeInTheDocument();
  });

  it("shows the transfer text once the migration reports onTransferStart", async () => {
    migrate.mockImplementation((options) => {
      options?.onTransferStart?.();
      return new Promise(() => {});
    });
    renderAt("/", <div>module content</div>);

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/Переношу дані в профіль/);
    expect(screen.queryByText("Завантаження…")).not.toBeInTheDocument();
  });

  // Обидві діри з browser QA 2026-08-04 (Obs-009). Синк-runtime-и раніше
  // жили в success-гілці переносу, тож будь-який шлях повз неї лишав сесію
  // без pull (reader) і без дренажу outbox (writer).
  it("boots both sync runtimes when there is nothing to migrate", async () => {
    // Звичайний вхід на чистому пристрої: анонімних даних нема, перенос
    // повертає 0 рядків раннім return-ом — саме той шлях, на якому writer
    // не піднімався ніколи.
    migrate.mockResolvedValue({ migratedRows: 0 });
    renderAt("/", <div>module content</div>);

    await screen.findByText("module content");
    // Навмисно «хоча б раз», а не точний лічильник: boot — fire-and-forget у
    // `finally`, тож повторний виклик нешкідливий (обидва boot-и повертають
    // наявний runtime), а рахувати виклики означало б ловити чужі хвости.
    await waitFor(() => expect(bootSyncForUser).toHaveBeenCalledWith("user-1"));
  });

  // data-46: анонімні рядки зарезервовані незавершеним переносом іншого
  // акаунта, тож `migrateAnonymousDataToProfile` повертає 0 рядків. Гейт
  // мусить стати `isReady` (інакше `useLocalUserId` дає null і записи нового
  // користувача мовчки не пишуться) і не лишати вічної смуги.
  it("стає ready без смуги й екрана збою, коли перенос для цього акаунта не потрібен", async () => {
    migrate.mockResolvedValue({ migratedRows: 0 });
    function ReadyProbe() {
      return (
        <div>{useAnonymousDataMigrationReady() ? "ready" : "not-ready"}</div>
      );
    }
    renderAt("/", <ReadyProbe />);

    await screen.findByText("ready");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(success).not.toHaveBeenCalled();
  });

  it("boots both sync runtimes even when the migration fails", async () => {
    migrate.mockRejectedValue(new Error("offline"));
    renderAt("/", <div>module content</div>);

    await screen.findByRole("button", { name: "Повторити" });
    await waitFor(() => expect(bootSyncForUser).toHaveBeenCalledWith("user-1"));
  });

  it("boots sync with the partition switch on the full path (switchPartition is not disabled)", async () => {
    // Порядок «перемикання партиції, потім reader/writer» перевіряє
    // `anonGateSync.test.ts`; тут гейт мусить викликати boot БЕЗ
    // `switchPartition: false`, інакше повний шлях лишив би партицію анонімною.
    migrate.mockRejectedValue(new Error("boom"));
    renderAt("/", <div>module content</div>);

    await waitFor(() => expect(bootSyncForUser).toHaveBeenCalled());
    expect(bootSyncForUser).toHaveBeenCalledWith("user-1");
    expect(bootSyncForUser.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("keeps the gate closed on failure and retries explicitly", async () => {
    migrate
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ migratedRows: 0 });
    renderAt("/", <div>module content</div>);

    const retry = await screen.findByRole("button", { name: "Повторити" });
    expect(screen.queryByText("module content")).not.toBeInTheDocument();
    await userEvent.click(retry);
    await screen.findByText("module content");
    await waitFor(() => expect(migrate).toHaveBeenCalledTimes(2));
    expect(success).not.toHaveBeenCalled();
  });

  // Провал переносу не має замикати застосунок: користувач мусить мати вихід,
  // інакше єдина детермінована помилка робить продукт непридатним після
  // реєстрації (QA перед бетою, 2026-08-01).
  it("lets the user defer a failed migration and keeps the app usable", async () => {
    migrate.mockRejectedValue(new Error("offline"));
    renderAt("/", <div>module content</div>);

    const defer = await screen.findByRole("button", {
      name: "Перенести пізніше",
    });
    await userEvent.click(defer);

    await screen.findByText("module content");
    expect(warning).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Дані ще не перенесено в профіль/),
    ).toBeInTheDocument();
  });

  it("remembers the deferral across remounts instead of re-blocking", async () => {
    migrate.mockRejectedValue(new Error("offline"));
    const first = renderAt("/", <div>module content</div>);
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Перенести пізніше",
      }),
    );
    await screen.findByText("module content");
    first.unmount();
    __resetAnonymousMigrationSingleFlightForTests();

    renderAt("/", <div>module content</div>);
    await screen.findByText("module content");
    expect(
      screen.queryByRole("button", { name: "Повторити" }),
    ).not.toBeInTheDocument();
  });

  describe("відкладений перенос: модулі мають куди писати", () => {
    const KEY = "hub_anon_migration_deferred_v1:user-1";
    function Ready() {
      return <div>ready: {String(useAnonymousDataMigrationReady())}</div>;
    }

    it("після «Перенести пізніше» модулі отримують партицію профілю", async () => {
      migrate.mockRejectedValue(new Error("offline"));
      renderAt("/", <Ready />);
      await userEvent.click(
        await screen.findByRole("button", { name: "Перенести пізніше" }),
      );
      expect(await screen.findByText("ready: true")).toBeInTheDocument();
      expect(openProfilePartition).toHaveBeenCalledWith("user-1");
      expect(
        screen.getByText(/Дані ще не перенесено в профіль/),
      ).toBeInTheDocument();
    });

    it("партиція не відкрилась: застосунок лишається закритим", async () => {
      migrate.mockRejectedValue(new Error("offline"));
      openProfilePartition.mockRejectedValue(new Error("no storage"));
      renderAt("/", <Ready />);
      await userEvent.click(
        await screen.findByRole("button", { name: "Перенести пізніше" }),
      );
      expect(
        await screen.findByRole("button", { name: "Повторити" }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/ready:/)).toBeNull();
    });

    it("наступний старт: лише розвідка, до її кінця модулів немає", async () => {
      localStorage.setItem(KEY, "1");
      let finish: (value: {
        migratedRows: number;
        sourceRows: number;
        transferPending: true;
      }) => void = () => {};
      migrate.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      renderAt("/", <Ready />);
      await waitFor(() => expect(migrate).toHaveBeenCalledTimes(1));
      expect(migrate.mock.calls[0]![0]?.probeOnly).toBe(true);
      expect(screen.queryByText(/ready:/)).toBeNull();
      await act(async () => {
        finish({ migratedRows: 0, sourceRows: 2, transferPending: true });
      });
      expect(await screen.findByText("ready: true")).toBeInTheDocument();
      expect(localStorage.getItem(KEY)).toBe("1");

      // Сервер відповів: наступний старт переносить, цей не чіпає модулі.
      act(() => markInitialPullComplete("user-1", {}));
      expect(localStorage.getItem(KEY)).toBe("retry");
      expect(migrate).toHaveBeenCalledTimes(1);
    });

    it("старт після звʼязку переносить і забуває відкладення", async () => {
      localStorage.setItem(KEY, "retry");
      migrate.mockResolvedValue({ migratedRows: 2, sourceRows: 2 });
      renderAt("/", <Ready />);
      expect(await screen.findByText("ready: true")).toBeInTheDocument();
      expect(migrate.mock.calls[0]![0]?.probeOnly).toBeUndefined();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(screen.queryByText(/Дані ще не перенесено в профіль/)).toBeNull();
    });

    it("повторний збій на старті не питає вдруге", async () => {
      localStorage.setItem(KEY, "retry");
      migrate.mockRejectedValue(new Error("offline"));
      renderAt("/", <Ready />);
      expect(await screen.findByText("ready: true")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Повторити" })).toBeNull();
      expect(localStorage.getItem(KEY)).toBe("1");
    });
  });

  // Регресія 2026-09-13 (звіт власника, PWA): плашка була простим сусідом
  // застосунку всередині `#root`, а той має фіксовану висоту й
  // `overflow: hidden`. Shell (`h-app-dvh` = `height: 100%` від рута)
  // зсовувався вниз рівно на висоту плашки, і нижній навбар виїжджав за
  // обрізаний край — застосунок лишався без навігації. Тримаємо контракт
  // верстки: плашка й діти — сусіди у flex-колонці, діти беруть залишок.
  it("тримає плашку й застосунок у flex-колонці, щоб навбар не виїхав", async () => {
    migrate.mockRejectedValue(new Error("boom"));
    renderAt("/", <div>module content</div>);
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Перенести пізніше",
      }),
    );
    const content = await screen.findByText("module content");

    const notice = screen.getByText(/Дані ще не перенесено в профіль/)
      .parentElement as HTMLElement;
    const childrenSlot = content.parentElement as HTMLElement;
    expect(notice.parentElement).toBe(childrenSlot.parentElement);
    const column = notice.parentElement as HTMLElement;
    expect(column.className).toContain("flex-col");
    expect(column.className).toContain("h-full");
    // Плашка не стискається, застосунок забирає весь залишок висоти.
    expect(notice.className).toContain("shrink-0");
    expect(childrenSlot.className).toContain("flex-1");
    expect(childrenSlot.className).toContain("min-h-0");
    // Друга половина того ж звіту: текст заїжджав під динамічний острів.
    expect(notice.className).toContain("safe-area-inset-top");
  });

  // E2E `routine-smoke`: після preflight ux-01 відкладений перенос
  // завершується за ~1 с, і досі це перемонтовувало модуль (діти стояли в
  // іншій позиції дерева з плашкою і без неї), тож відкритий діалог зникав.
  it("не перемонтовує дітей, коли відкладений перенос завершується", async () => {
    let finish: (value: { migratedRows: number }) => void = () => {};
    migrate.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    let mounts = 0;
    function Child() {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <div>module content</div>;
    }
    // Юридичний маршрут: єдиний, де діти живуть під час самого переносу.
    renderAt("/legal/privacy", <Child />);
    await screen.findByText("module content");
    expect(screen.getByText(/Дані ще не перенесено в профіль/)).toBeVisible();
    expect(mounts).toBe(1);

    await act(async () => {
      finish({ migratedRows: 0 });
    });
    await waitFor(() =>
      expect(
        screen.queryByText(/Дані ще не перенесено в профіль/),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText("module content")).toBeInTheDocument();
    expect(mounts).toBe(1);
  });

  // Той самий екран на LTE у метро: браузер сам каже, що мережі немає, і
  // тривожний текст про «незахищені синхронізацією» дані там просто
  // неправдивий — збою переносу не було, був обрив звʼязку.
  it("на офлайн-обриві показує причину, а не загальний текст збою", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      // Формулювання Safari для зірваного fetch — його і класифікує
      // `tickErrorReport` як транспортне.
      migrate.mockRejectedValue(new TypeError("Load failed"));
      renderAt("/", <div>module content</div>);

      expect(await screen.findByText(/Немає звʼязку/)).toBeInTheDocument();
      expect(
        screen.queryByText(/ще не захищені синхронізацією/),
      ).not.toBeInTheDocument();
    } finally {
      online.mockRestore();
    }
  });

  // Звіт власника прийшов трьома скріншотами одного й того самого тексту —
  // діагностувати не було чим. Причина має бути В КАДРІ, бо людина шле фото
  // екрана, а не заглядає в Sentry. Але саме причина: службовий префікс
  // кроку і `[vfs=… disk=…]` адресовані нам і лишаються в Sentry-повідомленні
  // (другий звіт власника, 2026-09-21).
  it("показує причину збою на екрані, без службового префікса і vfs", async () => {
    const error = Object.assign(
      new Error(
        "anon-migration/pull-before: Забагато запитів. Спробуй через 17 секунд. " +
          "[vfs=kvvfs disk=14/10254MB]",
      ),
      {
        name: "AnonymousMigrationStepError",
        step: "pull-before",
        detail: "Забагато запитів. Спробуй через 17 секунд.",
      },
    );
    migrate.mockRejectedValue(error);
    renderAt("/", <div>module content</div>);

    expect(
      await screen.findByText(
        "pull-before: Забагато запитів. Спробуй через 17 секунд.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/anon-migration\//)).not.toBeInTheDocument();
    expect(screen.queryByText(/vfs=/)).not.toBeInTheDocument();
  });

  // Зворотний бік: чужа помилка (не з нашого кроку) має показати технічний
  // клас збою, але не випадковий текст рушія.
  it("показує санітизований код, коли помилка не з переносу", async () => {
    migrate.mockRejectedValue(new TypeError("Load failed"));
    renderAt("/", <div>module content</div>);

    await screen.findByRole("button", { name: "Повторити" });
    expect(screen.getByText("unknown: TypeError")).toBeInTheDocument();
    expect(screen.queryByText(/Load failed/)).not.toBeInTheDocument();
  });

  it("показує крок і fallback, коли StepError має порожню причину", async () => {
    const error = Object.assign(new Error("anon-migration/claim: "), {
      name: "AnonymousMigrationStepError",
      step: "claim",
      detail: "",
    });
    migrate.mockRejectedValue(error);
    renderAt("/", <div>module content</div>);

    expect(await screen.findByText("claim: unknown")).toBeInTheDocument();
  });

  // Юридичні тексти мають лишатись доступними за будь-якого стану синку.
  it("never blocks legal routes while the migration is unfinished", async () => {
    migrate.mockReturnValue(new Promise(() => {}));
    renderAt("/legal/privacy", <div>legal content</div>);

    await screen.findByText("legal content");
    expect(migrate).toHaveBeenCalledTimes(1);
  });
});
