// @vitest-environment jsdom
/** @status Active */
import { afterEach, expect, it } from "vitest";
import { currentPathname } from "./routes";

afterEach(() => window.history.replaceState(null, "", "/"));

it.each([
  ["/?ref=test#start", "/"],
  ["/guides/monobank///?ref=test#start", "/guides/monobank"],
])("нормалізує адресу %s перед вибором маршруту", (address, expected) => {
  window.history.replaceState(null, "", address);
  expect(currentPathname()).toBe(expected);
});
