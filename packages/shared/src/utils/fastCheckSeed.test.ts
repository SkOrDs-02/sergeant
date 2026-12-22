import fc from "fast-check";
import { expect, it } from "vitest";

// Сторож підключення `@sergeant/config/vitest.fast-check-seed` у `setupFiles`:
// без нього fast-check мовчки повертається до сіду з годинника.
it.skipIf(process.env["FAST_CHECK_SEED"])(
  "property-тести беруть сід із setup-файлу, а не з годинника",
  () => {
    expect(fc.readConfigureGlobal().seed).toBeTypeOf("number");
  },
);
