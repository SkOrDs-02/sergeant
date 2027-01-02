import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import {
  collectPageErrors,
  settleToasts,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

/**
 * Аудит 2026-10-01, data-05: SQL-запис падає ПОСЕРЕД сесії (квота, SQLITE_IOERR),
 * хоча база відкрилась нормально. Очікування: людина бачить банер «Частина
 * записів не збереглась» (#1574), а журнал dual-write запис НЕ знімає (він
 * дограється на наступному буті).
 *
 * Лейн: smoke-конфіг, але теґ `@storage`, не `@critical` (щоб не гейтити PR):
 * потрібен лише Chromium (CDP `Storage.overrideQuotaForOrigin`), а бекенд не
 * потрібен взагалі, бо сценарій анонімний. Запуск: `pnpm --filter @sergeant/web
 * e2e:storage`.
 *
 * Квота, а не підміна коду: `quotaSize: 1` змушує справжній OPFS/SAH-пул
 * воркера кинути `QuotaExceededError` на першому ж рості журналу SQLite.
 */
test.use({ storageState: { cookies: [], origins: [] } });

type WorkerProbeWindow = Window & {
  sqliteWorkerProbe: {
    ready(): boolean;
    reportMessageError(): void;
    terminated(): boolean;
  };
};

test("@storage SQLite starts a fresh OPFS worker after a reply error", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);

  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.addInitScript(() => {
    let owner: Worker | undefined;
    let faulted: Worker | undefined;
    const terminated = new WeakSet<Worker>();
    const NativeWorker = window.Worker;
    window.Worker = class ObservedWorker extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const workerPath = new URL(url, location.href).pathname;
        if (!/\/sqliteWorker-[\w-]+\.js$/.test(workerPath)) return;
        this.addEventListener("message", ({ data, currentTarget }) => {
          if (data?.kind !== "open" || data.result?.diagnostics == null) return;
          if (currentTarget instanceof NativeWorker) owner = currentTarget;
        });
      }

      override terminate() {
        super.terminate();
        terminated.add(this);
      }
    };
    (window as WorkerProbeWindow).sqliteWorkerProbe = {
      ready: () => owner !== undefined && !terminated.has(owner),
      reportMessageError: () => {
        if (!owner?.onmessageerror) {
          throw new Error(
            "SQLite has no OPFS worker with a reply error handler",
          );
        }
        faulted = owner;
        owner.onmessageerror(new MessageEvent("messageerror"));
      },
      terminated: () => faulted !== undefined && terminated.has(faulted),
    };
  });

  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as WorkerProbeWindow).sqliteWorkerProbe.ready(),
      ),
    )
    .toBe(true);
  await page.evaluate(() =>
    (window as WorkerProbeWindow).sqliteWorkerProbe.reportMessageError(),
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as WorkerProbeWindow).sqliteWorkerProbe.terminated(),
      ),
    )
    .toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as WorkerProbeWindow).sqliteWorkerProbe.ready(),
      ),
    )
    .toBe(true);
});

const BANNER = "Частина записів не збереглась";
const JOURNAL_KEY = "sergeant.dual_write_journal_v1";

test("@storage неправильне підтвердження відкриття OPFS запускає резервну базу", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.addInitScript(() => {
    const observed = {
      replaced: false,
      terminated: false,
      openedMemory: false,
    };
    let failedWorker: Worker | undefined;
    const NativeWorker = window.Worker;
    window.Worker = class ReplyProbe extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (
          !/\/sqliteWorker-[\w-]+\.js$/.test(
            new URL(url, location.href).pathname,
          )
        )
          return;
        this.addEventListener("message", (event) => {
          const { data, currentTarget } = event;
          if (data?.kind !== "open") return;
          if (data.result?.dbName === ":memory:") {
            observed.openedMemory = true;
          } else if (
            !observed.replaced &&
            currentTarget instanceof NativeWorker
          ) {
            observed.replaced = true;
            failedWorker = currentTarget;
            Object.defineProperty(event, "data", {
              value: { id: data.id, ok: true, kind: "run" },
            });
          }
        });
      }

      override terminate() {
        super.terminate();
        if (this === failedWorker) observed.terminated = true;
      }
    };
    Object.defineProperty(window, "sqliteReplyProbe", { value: observed });
  });

  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect(page.getByRole("heading", { name: "Операції" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "sqliteReplyProbe")))
    .toEqual({ replaced: true, terminated: true, openedMemory: true });
});

interface JournalEntry {
  readonly module: string;
  readonly attempts?: number;
  readonly payload: unknown;
}

async function readJournal(page: Page): Promise<JournalEntry[]> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as JournalEntry[]) : [];
  }, JOURNAL_KEY);
}

async function openAddExpense(page: Page, title: string) {
  await settleToasts(page);
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Вручну/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Додати витрату" });
  await expect(dialog).toBeVisible();
  await page.getByLabel("Сума ₴").fill("89");
  await page.getByLabel("Назва").fill(title);
  return dialog;
}

async function setQuota(cdp: CDPSession, origin: string, bytes?: number) {
  // Без `quotaSize` перевизначення знімається.
  await cdp.send("Storage.overrideQuotaForOrigin", {
    origin,
    ...(bytes === undefined ? {} : { quotaSize: bytes }),
  });
}

test("@storage відмова postMessage зберігає витрату в журналі, наступний запис проходить", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(90_000);
  const failedTitle = `CLONE failure ${crypto.randomUUID()}`;
  const errors = await collectPageErrors(page);
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.addInitScript((title) => {
    const NativeWorker = window.Worker;
    window.Worker = class CloneProbe extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (
          !/\/sqliteWorker-[\w-]+\.js$/.test(
            new URL(url, location.href).pathname,
          )
        ) {
          return;
        }
        const send = this.postMessage.bind(this);
        Object.defineProperty(this, "postMessage", {
          value: (
            message: { bind?: unknown[]; statements?: { bind: unknown[] }[] },
            ...options: unknown[]
          ) => {
            const hasTitle = (bind: unknown[]) =>
              bind.some(
                (value) => typeof value === "string" && value.includes(title),
              );
            const targetsExpense =
              (message.bind && hasTitle(message.bind)) ||
              message.statements?.some(({ bind }) => hasTitle(bind));
            // Навмисно додаємо функцію, щоб саме браузер відхилив клонування.
            const payload = targetsExpense
              ? { ...message, probe: () => {} }
              : message;
            return Reflect.apply(send, undefined, [payload, ...options]);
          },
        });
      }
    };
  }, failedTitle);

  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  const failed = await openAddExpense(page, failedTitle);
  await failed
    .getByRole("button", { name: "Додати витрату", exact: true })
    .click();
  const banner = page.getByText(BANNER, { exact: true });
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(
      async () =>
        (await readJournal(page)).find(
          ({ module, payload }) =>
            module === "finyk" && JSON.stringify(payload).includes(failedTitle),
        )?.attempts ?? 0,
    )
    .toBeGreaterThanOrEqual(1);

  const next = await openAddExpense(
    page,
    `CLONE success ${crypto.randomUUID()}`,
  );
  await waitForSqliteRefreshAfter(page, "finyk", async () => {
    await next
      .getByRole("button", { name: "Додати витрату", exact: true })
      .click();
  });
  await expect(banner).toBeHidden({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("@storage data-05: вичерпана квота посеред сесії показує банер, а журнал не знімає запис", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "CDP Storage.* є лише в Chromium");
  test.setTimeout(120_000);
  const errors = await collectPageErrors(page);
  const healthy = `QUOTA ok ${crypto.randomUUID()}`;
  const failed = `QUOTA fail ${crypto.randomUUID()}`;

  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");

  // Базова лінія: поки місця вистачає, банера немає.
  const okDialog = await openAddExpense(page, healthy);
  await waitForSqliteRefreshAfter(page, "finyk", async () => {
    await okDialog
      .getByRole("button", { name: "Додати витрату", exact: true })
      .click();
  });
  await expect(okDialog).toBeHidden();
  await expect(page.getByText(BANNER, { exact: true })).toHaveCount(0);

  const cdp = await page.context().newCDPSession(page);
  const origin = new URL(page.url()).origin;
  await setQuota(cdp, origin, 1);
  try {
    const dialog = await openAddExpense(page, failed);
    await dialog
      .getByRole("button", { name: "Додати витрату", exact: true })
      .click();

    await expect(page.getByText(BANNER, { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    // Журнал тримає запис, який SQL не прийняв: `attempts` росте лише після
    // реального `errored > 0`, а не після самого додавання.
    await expect
      .poll(
        async () =>
          (await readJournal(page)).find(
            (e) =>
              e.module === "finyk" &&
              JSON.stringify(e.payload).includes(failed),
          )?.attempts ?? 0,
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(1);
  } finally {
    await setQuota(cdp, origin);
  }

  // Місце звільнилось: наступний чистий запис ховає банер сам.
  const recoverDialog = await openAddExpense(
    page,
    `QUOTA back ${crypto.randomUUID()}`,
  );
  await recoverDialog
    .getByRole("button", { name: "Додати витрату", exact: true })
    .click();
  await expect(page.getByText(BANNER, { exact: true })).toBeHidden({
    timeout: 15_000,
  });
  // Квота-збій у воркері не має валити сторінку необробленою помилкою.
  expect(errors).toEqual([]);
});
