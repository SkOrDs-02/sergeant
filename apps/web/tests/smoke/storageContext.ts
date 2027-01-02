// Status: Active. WebKit needs a disk-backed profile for OPFS smoke tests.
import {
  test as base,
  webkit,
  type Browser,
  type BrowserContextOptions,
} from "@playwright/test";

async function createWebKitStorageContext({
  storageState,
  ...options
}: BrowserContextOptions) {
  // Playwright creates and cleans up a separate temporary profile per call.
  const persistent = await webkit.launchPersistentContext("", options);
  try {
    if (storageState) await persistent.setStorageState(storageState);
    return persistent;
  } catch (error) {
    await persistent.close();
    throw error;
  }
}

export function createStorageContext(
  browser: Browser,
  options: BrowserContextOptions = {},
) {
  if (browser.browserType().name() === "webkit") {
    return createWebKitStorageContext(options);
  }
  return browser.newContext(options);
}

export const test = base.extend({
  context: async ({ context, browserName, storageState }, use) => {
    if (browserName !== "webkit") {
      await use(context);
      return;
    }
    // Playwright applies the project device options at launch. Disk-backed
    // profiles need their authenticated state restored after launch.
    const persistent = await createWebKitStorageContext(
      storageState ? { storageState } : {},
    );
    try {
      await use(persistent);
    } finally {
      await persistent.close();
    }
  },
});
