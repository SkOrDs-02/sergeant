// Status: Active
import { expect, test, type Page } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

const BUSY_TITLE = "Sergeant уже відкрито в іншій вкладці";
const OWNERSHIP_CHANNEL = "sergeant-db-ownership";
const LOCK_NAME = "sergeant-sqlite-db";
type WorkerOperation = "open" | "close";

type HandoffProbeWindow = Window & {
  handoffProbe: {
    hold(operation: WorkerOperation): void;
    release(): void;
    pending(): number;
    receivedClaims(): number;
    openedOpfs(): boolean;
  };
};

// Передачу перевіряє окремий SQLite Worker. Блокуємо precache PWA, щоб
// він не конкурував із завантаженням модулів на першому відкритті.
test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

async function installHandoffProbe(page: Page, initialHold?: WorkerOperation) {
  await page.addInitScript(
    ({ channelName, initialHold }) => {
      let hold = initialHold;
      let receivedClaims = 0;
      let openedOpfs = false;
      const queued: Array<() => void> = [];
      const NativeWorker = window.Worker;
      const NativeChannel = window.BroadcastChannel;
      window.Worker = class SqliteWorkerProbe extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          if (
            !/\/sqliteWorker-[\w-]+\.js$/.test(
              new URL(url, location.href).pathname,
            )
          ) {
            return;
          }
          this.addEventListener("message", ({ data }) => {
            if (data?.kind === "open" && data.result?.diagnostics != null) {
              openedOpfs = true;
            }
          });
          const send = this.postMessage.bind(this);
          Object.defineProperty(this, "postMessage", {
            value: (message: { kind?: string }, ...options: unknown[]) => {
              const forward = () =>
                Reflect.apply(send, undefined, [message, ...options]);
              if (hold && message.kind === hold) queued.push(forward);
              else forward();
            },
          });
        }
      };
      window.BroadcastChannel = class ClaimProbe extends NativeChannel {
        constructor(name: string) {
          super(name);
          if (name === channelName) {
            this.addEventListener("message", ({ data }) => {
              if (data?.type === "claim") receivedClaims += 1;
            });
          }
        }
      };
      (window as HandoffProbeWindow).handoffProbe = {
        hold: (operation) => {
          hold = operation;
        },
        release: () => {
          hold = undefined;
          for (const forward of queued.splice(0)) forward();
        },
        pending: () => queued.length,
        receivedClaims: () => receivedClaims,
        openedOpfs: () => openedOpfs,
      };
    },
    { channelName: OWNERSHIP_CHANNEL, initialHold },
  );
}

function waitForPausedOperation(page: Page) {
  return expect
    .poll(() =>
      page.evaluate(() =>
        (window as HandoffProbeWindow).handoffProbe.pending(),
      ),
    )
    .toBe(1);
}

function lockOwner(page: Page) {
  return page.evaluate(async (name) => {
    const { held } = await navigator.locks.query();
    return held?.find((lock) => lock.name === name)?.clientId ?? null;
  }, LOCK_NAME);
}

test("@storage повторне прохання не передає базу до завершення SQLite", async ({
  page: leader,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  await seedFTUX(leader, "post-ftux");
  await installHandoffProbe(leader);

  await leader.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(leader, "nutrition");
  const follower = await context.newPage();
  await follower.goto("/nutrition", { waitUntil: "domcontentloaded" });
  const busyFollower = follower.getByRole("heading", { name: BUSY_TITLE });
  const busyLeader = leader.getByRole("heading", { name: BUSY_TITLE });
  await expect(busyFollower).toBeVisible();

  await leader.evaluate(() =>
    (window as HandoffProbeWindow).handoffProbe.hold("close"),
  );
  try {
    await follower.getByRole("button", { name: "Працювати тут" }).click();
    await waitForPausedOperation(leader);
    await follower.evaluate((channelName) => {
      const channel = new BroadcastChannel(channelName);
      channel.postMessage({ type: "claim" });
      channel.close();
    }, OWNERSHIP_CHANNEL);
    await expect
      .poll(() =>
        leader.evaluate(() =>
          (window as HandoffProbeWindow).handoffProbe.receivedClaims(),
        ),
      )
      .toBe(2);
    await expect(busyLeader).toBeHidden();
    await expect(busyFollower).toBeVisible();
  } finally {
    await leader.evaluate(() =>
      (window as HandoffProbeWindow).handoffProbe.release(),
    );
  }

  await expect(busyLeader).toBeVisible();
  await waitForInitialSqliteRefresh(follower, "nutrition");
  await expect(follower.getByRole("heading", { name: "Огляд" })).toBeVisible();
});

test("@storage передача бази чекає на відкриття SQLite у першій вкладці", async ({
  page: leader,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  await seedFTUX(leader, "post-ftux");
  await installHandoffProbe(leader, "open");
  await leader.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForPausedOperation(leader);
  const initialOwner = await lockOwner(leader);
  expect(initialOwner).not.toBeNull();

  const follower = await context.newPage();
  await installHandoffProbe(follower);
  try {
    await follower.goto("/nutrition", { waitUntil: "domcontentloaded" });
    await follower.getByRole("button", { name: "Працювати тут" }).click();
    await expect
      .poll(() =>
        leader.evaluate(() =>
          (window as HandoffProbeWindow).handoffProbe.receivedClaims(),
        ),
      )
      .toBe(1);
    await expect.poll(() => lockOwner(leader)).toBe(initialOwner);
    await expect(
      follower.getByRole("heading", { name: BUSY_TITLE }),
    ).toBeVisible();
  } finally {
    await leader.evaluate(() =>
      (window as HandoffProbeWindow).handoffProbe.release(),
    );
  }

  await expect(leader.getByRole("heading", { name: BUSY_TITLE })).toBeVisible();
  await waitForInitialSqliteRefresh(follower, "nutrition");
  await expect(follower.getByRole("heading", { name: "Огляд" })).toBeVisible();
  await expect
    .poll(() =>
      follower.evaluate(() =>
        (window as HandoffProbeWindow).handoffProbe.openedOpfs(),
      ),
    )
    .toBe(true);
});

test("@storage інша вкладка отримує OPFS після таймауту закриття SQLite", async ({
  page: leader,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  await seedFTUX(leader, "post-ftux");
  await installHandoffProbe(leader);
  await leader.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(leader, "nutrition");

  const follower = await context.newPage();
  await installHandoffProbe(follower);
  await follower.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await leader.clock.install();
  await leader.evaluate(() =>
    (window as HandoffProbeWindow).handoffProbe.hold("close"),
  );
  await follower.getByRole("button", { name: "Працювати тут" }).click();
  await waitForPausedOperation(leader);
  await leader.clock.fastForward(31_000);

  await expect(leader.getByRole("heading", { name: BUSY_TITLE })).toBeVisible();
  await waitForInitialSqliteRefresh(follower, "nutrition");
  await expect
    .poll(() =>
      follower.evaluate(() =>
        (window as HandoffProbeWindow).handoffProbe.openedOpfs(),
      ),
    )
    .toBe(true);
});
