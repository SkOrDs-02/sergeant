// Status: Active
import { expect, test } from "@playwright/test";
import { KV_LS_FALLBACK_JOURNAL_KEY } from "../../src/core/db/kvLsFallbackJournal";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

type ReplayProbeWindow = Window & {
  kvReplayProbe: {
    paused(): boolean;
    release(): void;
    readValues: string[];
  };
};

test.use({ storageState: { cookies: [], origins: [] } });

test("@storage SQLite приймає записи, коли браузер блокує localStorage", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  await page.addInitScript(() => {
    const probe = { migrationSaved: false };
    Object.defineProperty(window, "sqliteNoLocalStorageProbe", {
      value: probe,
    });
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage access denied", "SecurityError");
      },
    });

    const NativeWorker = window.Worker;
    window.Worker = class StorageProbe extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (
          !/\/sqliteWorker-[\w-]+\.js$/.test(
            new URL(url, location.href).pathname,
          )
        )
          return;
        const send = this.postMessage.bind(this);
        const migrationWrites = new Set<number>();
        Object.defineProperty(this, "postMessage", {
          value: (
            message: { id: number; kind: string; bind?: unknown[] },
            ...args: unknown[]
          ) => {
            if (
              message.kind === "run" &&
              message.bind?.includes("storageManager_ran_migrations")
            ) {
              migrationWrites.add(message.id);
            }
            Reflect.apply(send, undefined, [message, ...args]);
          },
        });
        this.addEventListener("message", ({ data }) => {
          if (
            migrationWrites.delete(data?.id) &&
            data.ok &&
            data.kind === "run"
          ) {
            probe.migrationSaved = true;
          }
        });
      }
    };
  });

  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#auth-email")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => Reflect.get(window, "sqliteNoLocalStorageProbe").migrationSaved,
      ),
    )
    .toBe(true);
});

test("@storage SQLite зберігає правки, що надійшли під час перенесення журналу", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  const nonce = crypto.randomUUID();
  const draft = `test-draft-${nonce}`;
  const late = `test-late-${nonce}`;
  const first = `first-${nonce}`;
  const newer = `newer-${nonce}`;
  const added = `added-${nonce}`;
  const journal = KV_LS_FALLBACK_JOURNAL_KEY;

  await seedFTUX(page, "post-ftux");
  await page.addInitScript(
    ({ draft, first, journal, newer, added }) => {
      const seeded = sessionStorage.getItem(draft) === "1";
      if (!seeded) {
        sessionStorage.setItem(draft, "1");
        localStorage.setItem(draft, first);
        localStorage.setItem(journal, JSON.stringify([draft]));
      }
      const readValues: string[] = [];
      let release: (() => void) | undefined;
      const NativeWorker = window.Worker;
      window.Worker = class ReplayProbe extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          if (
            !/\/sqliteWorker-[\w-]+\.js$/.test(
              new URL(url, location.href).pathname,
            )
          )
            return;
          const send = this.postMessage.bind(this);
          Object.defineProperty(this, "postMessage", {
            value: (
              message: { kind?: string; bind?: unknown[] },
              ...args: unknown[]
            ) => {
              const forward = () =>
                Reflect.apply(send, undefined, [message, ...args]);
              if (
                !seeded &&
                message.kind === "run" &&
                message.bind?.includes(first)
              ) {
                release = forward;
              } else {
                forward();
              }
            },
          });
          this.addEventListener("message", ({ data }) => {
            if (data?.kind !== "all" || !Array.isArray(data.rows)) return;
            for (const value of [newer, added]) {
              if (
                data.rows.some(
                  (row: unknown) => Array.isArray(row) && row.includes(value),
                )
              ) {
                readValues.push(value);
              }
            }
          });
        }
      };
      (window as ReplayProbeWindow).kvReplayProbe = {
        paused: () => release !== undefined,
        release: () => {
          const forward = release;
          release = undefined;
          forward?.();
        },
        readValues,
      };
    },
    { draft, first, journal, newer, added },
  );

  await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await expect
    .poll(() =>
      page.evaluate(() => (window as ReplayProbeWindow).kvReplayProbe.paused()),
    )
    .toBe(true);
  await page.evaluate(
    ({ draft, late, newer, added, journal }) => {
      localStorage.setItem(draft, newer);
      localStorage.setItem(late, added);
      localStorage.setItem(journal, JSON.stringify([draft, late]));
      (window as ReplayProbeWindow).kvReplayProbe.release();
    },
    { draft, late, newer, added, journal },
  );
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), journal))
    .toBeNull();

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as ReplayProbeWindow).kvReplayProbe.readValues,
      ),
    )
    .toEqual(expect.arrayContaining([newer, added]));
});

test.describe("помилка перенесення резервного запису", () => {
  test.use({ serviceWorkers: "block" });

  test("@storage нова правка перемагає старий запис журналу після перезавантаження", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Сценарію потрібен робочий OPFS SAH.",
    );
    test.setTimeout(90_000);
    const setting = "nutrition_shopping_pantry_math_v1";
    const journal = KV_LS_FALLBACK_JOURNAL_KEY;
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux");
    await page.addInitScript(
      ({ setting, journal }) => {
        if (!/^https?:$/.test(location.protocol)) return;
        const seeded =
          sessionStorage.getItem("kv-replay-failure-probe") === "1";
        if (!seeded) {
          sessionStorage.setItem("kv-replay-failure-probe", "1");
          localStorage.setItem(setting, "false");
          localStorage.setItem(journal, JSON.stringify([setting]));
        }
        const probe = { readUpdatedSetting: false };
        Object.defineProperty(window, "kvReplaySettingProbe", { value: probe });
        const NativeWorker = window.Worker;
        let failed = false;
        window.Worker = class FailedReplayProbe extends NativeWorker {
          constructor(url: string | URL, options?: WorkerOptions) {
            super(url, options);
            if (
              !/\/sqliteWorker-[\w-]+\.js$/.test(
                new URL(url, location.href).pathname,
              )
            )
              return;
            const send = this.postMessage.bind(this);
            Object.defineProperty(this, "postMessage", {
              value: (
                message: { kind?: string; bind?: unknown[] },
                ...args: unknown[]
              ) => {
                if (
                  !seeded &&
                  !failed &&
                  message.kind === "run" &&
                  message.bind?.includes(setting)
                ) {
                  failed = true;
                  throw new Error("Перерване перенесення резервного запису");
                }
                Reflect.apply(send, undefined, [message, ...args]);
              },
            });
            this.addEventListener("message", ({ data }) => {
              if (data?.kind !== "all" || !Array.isArray(data.rows)) return;
              if (
                data.rows.some(
                  (row: unknown) =>
                    Array.isArray(row) &&
                    row.includes(setting) &&
                    row.includes("true"),
                )
              ) {
                probe.readUpdatedSetting = true;
              }
            });
          }
        };
      },
      { setting, journal },
    );

    await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    const product = page.getByRole("textbox", { name: "Назва продукту" });
    const open = page.getByRole("button", {
      name: "Додати продукти",
      exact: true,
    });
    await expect(product.or(open).first()).toBeVisible();
    if (!(await product.isVisible())) await open.click();
    await product.fill("какао 350 г");
    await page.getByRole("button", { name: "Додати", exact: true }).click();
    const shelf = page.getByRole("dialog", { name: "Додати продукти" });
    if (await shelf.isVisible()) {
      await shelf.getByRole("button", { name: "Закрити", exact: true }).click();
    }
    await expect(
      page.getByRole("button", { name: "Редагувати какао", exact: true }),
    ).toBeVisible();

    await page.getByRole("tab", { name: "Покупки" }).click();
    const shopping = page.getByRole("textbox", {
      name: "Назва товару для списку покупок",
    });
    await shopping.fill("какао");
    await shopping.press("Enter");
    const toggle = page.getByRole("button", { name: "Враховувати комору" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), journal),
    ).toContain(setting);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), journal))
      .toBeNull();

    const shoppingUrl = page.url();
    await page.goto("about:blank");
    await page.goto(shoppingUrl, { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await expect
      .poll(() =>
        page.evaluate(
          () => Reflect.get(window, "kvReplaySettingProbe").readUpdatedSetting,
        ),
      )
      .toBe(true);
  });
});
