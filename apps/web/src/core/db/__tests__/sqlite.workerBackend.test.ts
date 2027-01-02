// @vitest-environment jsdom
/**
 * @status Active
 *
 * Спека `docs/work/specs/sqlite-opfs-worker.md`: база у воркері.
 *
 * Від 2026-11-18 (PR-T1, рішення власника Б) головнопотокового шляху немає
 * зовсім: будь-яка невдача OPFS у воркері веде в базу `:memory:` теж у
 * воркері, а sqlite-wasm на головному потоці не вантажиться за жодних умов.
 * Тести стережуть саме це, плюс те, що старе kvvfs-сховище на такому шляху
 * не відкривається і не позначається перелитим.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetSqliteDbForTests,
  getSqliteDb,
  switchSqliteUser,
  wipeSqliteDb,
} from "../sqlite";
import { readPendingSqliteWipes } from "../sqliteOrphanCleanup";
import { __resetDbOwnershipForTests, claimDbOwnership } from "../dbOwnership";
import { sqlite3InitModuleMock } from "./sqlite-wasm-fake";

vi.mock("@sqlite.org/sqlite-wasm", () => import("./sqlite-wasm-fake"));
const handoff = vi.hoisted(() => ({
  close: null as (() => Promise<void>) | null,
}));
vi.mock("../dbOwnership.js", async (importOriginal) => {
  const ownership = await importOriginal<typeof import("../dbOwnership.js")>();
  return {
    ...ownership,
    claimDbOwnership: vi.fn(ownership.claimDbOwnership),
    onYieldRequested(handler: () => Promise<void>) {
      handoff.close = handler;
      ownership.onYieldRequested(handler);
    },
  };
});
vi.mock("../../observability/sentry.js", () => ({
  addSentryBreadcrumb: vi.fn(),
  captureExceptionWhenReady: vi.fn(),
  setSentryTag: vi.fn(),
}));
vi.mock("../sqliteWorkerClient.js", () => ({
  openSqliteInWorker: vi.fn(),
  openSqliteMemoryInWorker: vi.fn(),
}));
vi.mock("../kvvfsHandoff.js", () => ({
  isHandoffDone: vi.fn(() => true),
  hasKvvfsData: vi.fn(() => false),
  markHandoffDone: vi.fn(),
  readKvvfsSnapshot: vi.fn(() => null),
  pruneForeignPartitionRows: vi.fn(async () => 0),
  takeKvvfsCensus: vi.fn(async () => ({
    userIds: [],
    outboxRows: 0,
    kvStoreRows: 0,
  })),
  canRemoveKvvfsStore: vi.fn(() => false),
  removeKvvfsStore: vi.fn(() => 0),
  isAnotherAccountHandoffDone: vi.fn(() => false),
}));

import {
  openSqliteInWorker,
  openSqliteMemoryInWorker,
} from "../sqliteWorkerClient.js";
import {
  hasKvvfsData,
  isHandoffDone,
  markHandoffDone,
  pruneForeignPartitionRows,
  readKvvfsSnapshot,
} from "../kvvfsHandoff.js";
import {
  __resetActiveSqliteVfsForTests,
  readActiveSqliteVfs,
  readSqliteLegacyStoreKept,
  readSqliteVfsFallbackReason,
} from "../storageBackendState";
import {
  captureExceptionWhenReady,
  setSentryTag,
} from "../../observability/sentry.js";

function fakeWorkerConnection(dbName = "sergeant-anon.db") {
  return {
    dbName,
    grewBy: 0,
    imported: false,
    exec: vi.fn(async () => {}),
    run: vi.fn(async () => {}),
    batch: async () => {},
    all: vi.fn(async () => [] as unknown[]),
    diagnostics: vi.fn(async () => ({ capacity: 24, fileCount: 2 })),
    close: vi.fn(async () => {}),
    wipe: vi.fn(async () => {}),
    prune: vi.fn(async () => ({ removed: [], kept: [] })),
  };
}

beforeEach(() => {
  __resetSqliteDbForTests();
  __resetDbOwnershipForTests();
  vi.mocked(claimDbOwnership).mockReset();
  __resetActiveSqliteVfsForTests();
  vi.mocked(openSqliteInWorker).mockReset();
  vi.mocked(openSqliteMemoryInWorker).mockReset();
  vi.mocked(openSqliteMemoryInWorker).mockImplementation(async () =>
    fakeWorkerConnection(":memory:"),
  );
  vi.mocked(isHandoffDone).mockReturnValue(true);
  vi.mocked(hasKvvfsData).mockReturnValue(false);
  vi.mocked(markHandoffDone).mockClear();
  vi.mocked(pruneForeignPartitionRows).mockClear();
  vi.mocked(readKvvfsSnapshot).mockClear();
  vi.mocked(readKvvfsSnapshot).mockReturnValue(null);
  vi.mocked(setSentryTag).mockClear();
  sqlite3InitModuleMock.mockClear();
});

afterEach(() => {
  __resetSqliteDbForTests();
  // PR-T1: що б не сталось у тесті, sqlite-wasm на головний потік не
  // потрапляє. Раніше тут жили OPFS-SAH і kvvfs власною копією модуля.
  expect(sqlite3InitModuleMock).not.toHaveBeenCalled();
});

describe("бекенд бази у воркері", () => {
  it("очищення чекає на відкриття SQLite і прибирає саме попередній хендл", async () => {
    await switchSqliteUser("wipe-during-open");
    const previous = fakeWorkerConnection("sergeant-wipe-during-open.db");
    const next = fakeWorkerConnection();
    let finishOpening = () => {};
    let finishWiping = () => {};
    const opening = new Promise<typeof previous>((resolve) => {
      finishOpening = () => resolve(previous);
    });
    previous.wipe.mockReturnValue(
      new Promise<void>((resolve) => {
        finishWiping = resolve;
      }),
    );
    vi.mocked(claimDbOwnership).mockResolvedValue("leader");
    vi.mocked(openSqliteInWorker)
      .mockReturnValueOnce(opening)
      .mockResolvedValue(next);

    const boot = getSqliteDb();
    await vi.waitFor(() => expect(openSqliteInWorker).toHaveBeenCalledOnce());
    const wiped = vi.fn();
    const teardown = wipeSqliteDb().then(wiped);
    const fresh = getSqliteDb();
    const switchToAnon = switchSqliteUser(null);
    try {
      expect(claimDbOwnership).toHaveBeenCalledOnce();
      expect(wiped).not.toHaveBeenCalled();
      finishOpening();
      await vi.waitFor(() => expect(previous.wipe).toHaveBeenCalledOnce());
      expect(readPendingSqliteWipes()).toContain(
        "sergeant-wipe-during-open.db",
      );
      expect(previous.close).not.toHaveBeenCalled();
      expect(claimDbOwnership).toHaveBeenCalledOnce();
      expect(wiped).not.toHaveBeenCalled();
    } finally {
      finishOpening();
      finishWiping();
      await Promise.allSettled([boot, teardown, fresh, switchToAnon]);
    }

    expect(previous.wipe).toHaveBeenCalledOnce();
    expect(previous.wipe).toHaveBeenCalledBefore(previous.close);
    expect(next.wipe).not.toHaveBeenCalled();
    expect(await boot).not.toBe(await fresh);
    expect(await getSqliteDb()).toBe(await fresh);
    expect(openSqliteInWorker).toHaveBeenLastCalledWith(
      "sergeant-anon.db",
      expect.any(Object),
    );
  });

  it("перемикання партиції чекає на відкриття й закриття попередньої бази", async () => {
    const previous = fakeWorkerConnection();
    const next = fakeWorkerConnection("sergeant-next.db");
    let finishOpening = () => {};
    let finishClosing = () => {};
    const opening = new Promise<typeof previous>((resolve) => {
      finishOpening = () => resolve(previous);
    });
    const closing = new Promise<void>((resolve) => {
      finishClosing = resolve;
    });
    previous.close.mockReturnValue(closing);
    vi.mocked(claimDbOwnership).mockResolvedValue("leader");
    vi.mocked(openSqliteInWorker)
      .mockReturnValueOnce(opening)
      .mockResolvedValue(next);

    const oldRequest = getSqliteDb();
    await vi.waitFor(() => expect(openSqliteInWorker).toHaveBeenCalledOnce());
    const switched = vi.fn();
    const switching = switchSqliteUser("next").then(switched);
    const duplicateDone = vi.fn();
    const duplicate = switchSqliteUser("next").then(duplicateDone);
    const newRequest = getSqliteDb();
    try {
      expect(claimDbOwnership).toHaveBeenCalledOnce();
      finishOpening();
      await vi.waitFor(() => expect(previous.close).toHaveBeenCalledOnce());
      expect(claimDbOwnership).toHaveBeenCalledOnce();
      expect(switched).not.toHaveBeenCalled();
      expect(duplicateDone).not.toHaveBeenCalled();
    } finally {
      finishOpening();
      finishClosing();
      await Promise.allSettled([oldRequest, newRequest, switching, duplicate]);
    }

    expect(await oldRequest).not.toBe(await newRequest);
    expect(openSqliteInWorker).toHaveBeenCalledTimes(2);
    expect(openSqliteInWorker).toHaveBeenLastCalledWith(
      "sergeant-next.db",
      expect.any(Object),
    );
    expect(switched).toHaveBeenCalledOnce();
    expect(duplicateDone).toHaveBeenCalledOnce();
  });

  it("під час двох швидких перемикань відкриває лише останню партицію", async () => {
    const previous = fakeWorkerConnection();
    let finishClosing = () => {};
    previous.close.mockReturnValue(
      new Promise<void>((resolve) => {
        finishClosing = resolve;
      }),
    );
    vi.mocked(openSqliteInWorker)
      .mockResolvedValueOnce(previous)
      .mockResolvedValue(fakeWorkerConnection("sergeant-final.db"));
    await getSqliteDb();

    const first = switchSqliteUser("intermediate");
    const read = getSqliteDb();
    const second = switchSqliteUser("final");
    try {
      await vi.waitFor(() => expect(previous.close).toHaveBeenCalledOnce());
      expect(openSqliteInWorker).toHaveBeenCalledOnce();
    } finally {
      finishClosing();
      await Promise.allSettled([first, second, read]);
    }

    await expect(read).resolves.toBe(await getSqliteDb());
    expect(openSqliteInWorker).toHaveBeenCalledTimes(2);
    expect(openSqliteInWorker).toHaveBeenLastCalledWith(
      "sergeant-final.db",
      expect.any(Object),
    );
  });

  it("помилка закриття старої партиції не залишає чергу відкриття заблокованою", async () => {
    const previous = fakeWorkerConnection();
    previous.close.mockRejectedValue(new Error("SQLite close failed"));
    const next = fakeWorkerConnection("sergeant-next.db");
    vi.mocked(openSqliteInWorker)
      .mockResolvedValueOnce(previous)
      .mockResolvedValue(next);
    await getSqliteDb();

    const switching = switchSqliteUser("next");
    const queued = getSqliteDb();

    await expect(switching).rejects.toThrow("SQLite close failed");
    await expect(queued).resolves.toMatchObject({ vfs: "opfs-sahpool" });
    expect(openSqliteInWorker).toHaveBeenLastCalledWith(
      "sergeant-next.db",
      expect.any(Object),
    );
  });

  it("передача дочікується закриття, а старі запити отримують базу послідовника", async () => {
    const conn = fakeWorkerConnection();
    let finishOpening = () => {};
    let finishClosing = () => {};
    const opening = new Promise<typeof conn>((resolve) => {
      finishOpening = () => resolve(conn);
    });
    const closing = new Promise<void>((resolve) => {
      finishClosing = resolve;
    });
    conn.close.mockReturnValue(closing);
    vi.mocked(claimDbOwnership)
      .mockResolvedValueOnce("leader")
      .mockResolvedValue("follower");
    vi.mocked(openSqliteInWorker).mockReturnValue(opening);
    if (!handoff.close) throw new Error("SQLite has no handoff handler");

    const boot = getSqliteDb();
    await vi.waitFor(() => expect(openSqliteInWorker).toHaveBeenCalledOnce());
    const handedOff = vi.fn();
    const release = handoff.close().then(handedOff);
    try {
      const follower = await getSqliteDb();
      expect(follower.vfs).toBe("memory");
      expect(handedOff).not.toHaveBeenCalled();
      finishOpening();

      await expect(boot).resolves.toBe(follower);
      expect(conn.close).toHaveBeenCalledOnce();
      expect(handedOff).not.toHaveBeenCalled();
      await expect(getSqliteDb()).resolves.toBe(follower);
      expect(openSqliteMemoryInWorker).toHaveBeenCalledOnce();
    } finally {
      finishOpening();
      finishClosing();
      await release;
    }
    expect(handedOff).toHaveBeenCalledOnce();
  });

  it("дозволяє завершити передачу, якщо хендл так і не відкрився", async () => {
    let failOpening = () => {};
    const opening = new Promise<never>((_resolve, reject) => {
      failOpening = () => reject(new Error("OPFS unavailable"));
    });
    vi.mocked(claimDbOwnership)
      .mockResolvedValueOnce("leader")
      .mockResolvedValue("follower");
    vi.mocked(openSqliteInWorker).mockReturnValue(opening);
    vi.mocked(openSqliteMemoryInWorker).mockRejectedValueOnce(
      new Error("Memory worker unavailable"),
    );
    if (!handoff.close) throw new Error("SQLite has no handoff handler");

    const boot = expect(getSqliteDb()).rejects.toThrow(
      "Memory worker unavailable",
    );
    await vi.waitFor(() => expect(openSqliteInWorker).toHaveBeenCalledOnce());
    const release = handoff.close();
    failOpening();

    await boot;
    await expect(release).resolves.toBeUndefined();
    await expect(getSqliteDb()).resolves.toMatchObject({ vfs: "memory" });
  });

  it("запити йдуть у воркер без жодного прапорця (стадія 3)", async () => {
    const conn = fakeWorkerConnection();
    vi.mocked(openSqliteInWorker).mockResolvedValue(conn);

    const handle = await getSqliteDb();
    await handle.migrationClient().exec("CREATE TABLE t (id INTEGER)");

    expect(handle.vfs).toBe("opfs-sahpool");
    expect(conn.exec).toHaveBeenCalledWith("CREATE TABLE t (id INTEGER)");
    // Головнопотоковий модуль під цим прапорцем не потрібен — і не
    // вантажиться. Це половина сенсу переїзду: важкий WASM не займає
    // головний потік.
    expect(sqlite3InitModuleMock).not.toHaveBeenCalled();
  });

  it("переливає стару базу один раз і ставить позначку ОСТАННЬОЮ", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(false);
    const snapshot = { size: 4096, journal: null, pages: ["page-1"] };
    vi.mocked(readKvvfsSnapshot).mockReturnValue(snapshot);
    const conn = fakeWorkerConnection();
    vi.mocked(openSqliteInWorker).mockResolvedValue({
      ...conn,
      imported: true,
    });

    await getSqliteDb();

    expect(vi.mocked(openSqliteInWorker).mock.calls[0]?.[1]).toMatchObject({
      importKvvfs: snapshot,
    });
    expect(pruneForeignPartitionRows).toHaveBeenCalled();
    expect(markHandoffDone).toHaveBeenCalledWith("anon");
  });

  it("підчищає партиції навіть коли файл уже існував", async () => {
    // Попередня спроба могла впасти рівно між імпортом і підчищанням:
    // файл на місці, позначки немає, чужі рядки всередині. Пропустити
    // підчищання тут означало б залишити їх назавжди.
    vi.mocked(isHandoffDone).mockReturnValue(false);
    vi.mocked(openSqliteInWorker).mockResolvedValue({
      ...fakeWorkerConnection(),
      imported: false,
    });

    await getSqliteDb();

    expect(pruneForeignPartitionRows).toHaveBeenCalled();
  });

  it("не чіпає перелиття вдруге, коли позначка вже стоїть", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(true);
    vi.mocked(openSqliteInWorker).mockResolvedValue(fakeWorkerConnection());

    await getSqliteDb();

    // Головне тут — що мегабайти рядків `localStorage` не читаються щоразу
    // заради сховища, яке вже перелито.
    expect(readKvvfsSnapshot).not.toHaveBeenCalled();
    expect(pruneForeignPartitionRows).not.toHaveBeenCalled();
  });

  // PR-T1 (рішення власника Б): пристрій без OPFS у воркері більше не
  // відкриває kvvfs. Старе сховище не перелите — і НЕ позначається
  // перелитим, тож після оновлення браузера перелиття відбудеться.
  it("без OPFS у воркері: памʼять у воркері, kvvfs не відкривається і не позначається", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(false);
    vi.mocked(hasKvvfsData).mockReturnValue(true);
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("Missing required OPFS APIs."),
    );

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("memory");
    expect(openSqliteMemoryInWorker).toHaveBeenCalledTimes(1);
    expect(markHandoffDone).not.toHaveBeenCalled();
    expect(readActiveSqliteVfs()).toBe("memory");
    expect(readSqliteVfsFallbackReason()).toBe("unsupported");
    expect(readSqliteLegacyStoreKept()).toBe(true);
    expect(setSentryTag).toHaveBeenCalledWith("sqlite.kvvfs_stranded", "true");
  });

  it("без OPFS і без старого сховища банеру нема чого обіцяти про старі записи", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(false);
    vi.mocked(hasKvvfsData).mockReturnValue(false);
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("Missing required OPFS APIs."),
    );

    await getSqliteDb();

    expect(readSqliteVfsFallbackReason()).toBe("unsupported");
    expect(readSqliteLegacyStoreKept()).toBe(false);
  });

  // CodeRabbit на #1692: відмови середовища з `getDirectory()` чи
  // встановлення пулу приходять не тільки текстом «Missing required OPFS
  // APIs». Заборонене сховище повтором не лікується.
  it.each(["SecurityError", "NotSupportedError"])(
    "%s з воркера = «не підтримується», без поради перезавантажити",
    async (name) => {
      const denied = new Error("The operation is insecure.");
      denied.name = name;
      vi.mocked(openSqliteInWorker).mockRejectedValue(denied);

      const handle = await getSqliteDb();

      expect(handle.vfs).toBe("memory");
      expect(readSqliteVfsFallbackReason()).toBe("unsupported");
      expect(openSqliteInWorker).toHaveBeenCalledTimes(1);
    },
  );

  it("старе сховище лишається «збереженим» і тоді, коли причина не «не підтримується»", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(false);
    vi.mocked(hasKvvfsData).mockReturnValue(true);
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("kvvfs-handoff: quick_check failed: corrupt"),
    );

    await getSqliteDb();

    expect(readSqliteVfsFallbackReason()).toBeNull();
    expect(readSqliteLegacyStoreKept()).toBe(true);
  });

  it("таймаут — не «браузер не підтримує»: банер лишає пораду перезавантажити", async () => {
    const hung = new Error("sqlite-worker: timed out");
    hung.name = "SqliteWorkerOpenTimeoutError";
    vi.mocked(openSqliteInWorker).mockRejectedValue(hung);

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("memory");
    expect(readSqliteVfsFallbackReason()).toBeNull();
  });

  // Зіпсований знімок kvvfs кидає у воркері (quick_check), і відкриття
  // OPFS падає цілком. Позначки немає — наступний запуск спробує знову;
  // порожнього файлу, який назавжди відрізав би старі дані, теж немає.
  it("збій перелиття не ставить позначку і не лишає людину без бази", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(false);
    vi.mocked(readKvvfsSnapshot).mockReturnValue({
      size: 4096,
      journal: null,
      pages: ["broken"],
    });
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("kvvfs-handoff: quick_check failed: corrupt"),
    );

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("memory");
    expect(markHandoffDone).not.toHaveBeenCalled();
  });

  it("якщо не піднявся навіть воркер — getSqliteDb відхиляється, а стан чесно «памʼять»", async () => {
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("sqlite-worker: Worker is unavailable"),
    );
    vi.mocked(openSqliteMemoryInWorker).mockRejectedValue(
      new Error("sqlite-worker: Worker is unavailable"),
    );

    await expect(getSqliteDb()).rejects.toThrow(/Worker is unavailable/);
    expect(readActiveSqliteVfs()).toBe("memory");
    expect(readSqliteVfsFallbackReason()).toBe("unsupported");
    expect(setSentryTag).toHaveBeenCalledWith("sqlite.vfs", "none");
  });

  // Після перелиття старе сховище лишається на пристрої як знімок на момент
  // переїзду (`kvvfsHandoff.ts` навмисно його не чистить). Відкрити його
  // вдруге означає показати торішні дані поруч із живою базою іншої вкладки.
  it("після перелиття невдача воркера веде в памʼять, а не в старий стор", async () => {
    vi.mocked(isHandoffDone).mockReturnValue(true);
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("Missing required OPFS APIs."),
    );

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("memory");
  });

  // Вкладка, якій не дісталось лідерство, НЕ має відкрити персистентного
  // сховища жодного роду: два стори на один акаунт — це два різні набори
  // даних, а не резервна копія. Ретраї вище тут не допоможуть — сусідня
  // вкладка тримає пул скільки завгодно довго.
  it("послідовник не відкриває персистентного сховища навіть із робочим воркером", async () => {
    Object.defineProperty(globalThis.navigator, "locks", {
      value: {
        request: (
          _name: string,
          options: { ifAvailable?: boolean },
          cb: (lock: object | null) => unknown,
        ) =>
          options.ifAvailable
            ? Promise.resolve(cb(null))
            : new Promise<void>(() => {}),
      },
      configurable: true,
    });
    try {
      vi.mocked(isHandoffDone).mockReturnValue(false);
      vi.mocked(hasKvvfsData).mockReturnValue(true);
      vi.mocked(openSqliteInWorker).mockResolvedValue(fakeWorkerConnection());

      const handle = await getSqliteDb();

      expect(handle.vfs).toBe("memory");
      expect(openSqliteInWorker).not.toHaveBeenCalled();
      expect(openSqliteMemoryInWorker).toHaveBeenCalledTimes(1);
      expect(readSqliteVfsFallbackReason()).toBe("pool-busy");
      // Неперелите старе сховище: банер послідовника каже, що записи цілі.
      expect(readSqliteLegacyStoreKept()).toBe(true);
    } finally {
      Object.defineProperty(globalThis.navigator, "locks", {
        value: undefined,
        configurable: true,
      });
    }
  });

  it("перечікує зайнятий SAH-пул замість того, щоб осісти в памʼяті", async () => {
    // Прод 2026-09-21 (Chrome 151, Android): воркер попереднього
    // завантаження ще тримав хендли, перша спроба падала за 70 мс після
    // старту — і сесія лишалась на localStorage зі стелею ~5 МБ.
    const busy = new Error(
      "Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': " +
        "Access Handles cannot be created if there is another open Access Handle",
    );
    vi.mocked(openSqliteInWorker)
      .mockRejectedValueOnce(busy)
      .mockResolvedValue(fakeWorkerConnection());

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("opfs-sahpool");
    expect(openSqliteInWorker).toHaveBeenCalledTimes(2);
  });

  it("перечікує зайнятий пул і на WebKit (InvalidStateError)", async () => {
    // Фідбек власника 2026-12-14, iPhone PWA: WebKit на файл, який ще
    // тримає воркер попередньої сторінки, кидає `InvalidStateError`, а не
    // хромівське «Access Handles cannot be created», і повтору не було.
    const busy = new Error("The object is in an invalid state.");
    busy.name = "InvalidStateError";
    vi.mocked(openSqliteInWorker)
      .mockRejectedValueOnce(busy)
      .mockResolvedValue(fakeWorkerConnection());

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("opfs-sahpool");
    expect(openSqliteInWorker).toHaveBeenCalledTimes(2);
  });

  it("WebKit-пул так і не звільнився: памʼять, без «іншої вкладки», з подією в Sentry", async () => {
    const busy = new Error("The object is in an invalid state.");
    busy.name = "InvalidStateError";
    vi.mocked(openSqliteInWorker).mockRejectedValue(busy);

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("memory");
    // Перша спроба і чотири повтори (150 / 400 / 1000 / 2000 мс).
    expect(openSqliteInWorker).toHaveBeenCalledTimes(5);
    expect(readSqliteVfsFallbackReason()).toBeNull();
    expect(captureExceptionWhenReady).toHaveBeenCalledWith(
      busy,
      expect.objectContaining({
        tags: expect.objectContaining({
          "sqlite.fallback.error_name": "InvalidStateError",
          "sqlite.fallback.reason": "other",
        }),
      }),
    );
  }, 10_000);

  it("не ретраїть там, де середовище відмовило чесно", async () => {
    // Пристрій без OPFS не подобрішає від очікування: зайві спроби лише
    // додали б півсекунди до кожного холодного старту.
    vi.mocked(openSqliteInWorker).mockRejectedValue(
      new Error("Missing required OPFS APIs."),
    );

    await getSqliteDb();

    expect(openSqliteInWorker).toHaveBeenCalledTimes(1);
  });

  it("перша спроба висне, друга відкриває OPFS: не memory (аудит 2026-09-29)", async () => {
    const hung = new Error("sqlite-worker: timed out");
    hung.name = "SqliteWorkerOpenTimeoutError";
    vi.mocked(openSqliteInWorker)
      .mockRejectedValueOnce(hung)
      .mockResolvedValue(fakeWorkerConnection());

    const handle = await getSqliteDb();

    expect(handle.vfs).toBe("opfs-sahpool");
    expect(openSqliteInWorker).toHaveBeenCalledTimes(2);
    // Повтор іде з коротшим таймаутом, щоб холодний старт лишався скінченним.
    expect(vi.mocked(openSqliteInWorker).mock.calls[0]?.[1]).not.toHaveProperty(
      "openTimeoutMs",
    );
    expect(vi.mocked(openSqliteInWorker).mock.calls[1]?.[1]).toMatchObject({
      openTimeoutMs: 10_000,
    });
  });

  it("два таймаути поспіль: одна повторна спроба і фолбек, не безмежно", async () => {
    const hung = new Error("sqlite-worker: timed out");
    hung.name = "SqliteWorkerOpenTimeoutError";
    vi.mocked(openSqliteInWorker).mockRejectedValue(hung);

    const handle = await getSqliteDb();

    expect(handle.vfs).not.toBe("opfs-sahpool");
    expect(openSqliteInWorker).toHaveBeenCalledTimes(2);
  });
});
