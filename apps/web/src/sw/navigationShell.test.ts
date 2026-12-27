import { describe, expect, it, vi } from "vitest";
import { NAVIGATION_DENYLIST, resolveNavigation } from "./navigationShell";

describe("resolveNavigation", () => {
  it("віддає оболонку з прекешу і не йде в мережу", async () => {
    const network = vi.fn(async () => "new-build-html");
    const match = async (url: string) =>
      url === "/index.html" ? "precached-html" : undefined;
    expect(await resolveNavigation(match, network)).toBe("precached-html");
    expect(network).not.toHaveBeenCalled();
  });

  it("іде в мережу, коли прекеш порожній або недоступний", async () => {
    const network = async () => "network-html";
    expect(await resolveNavigation(async () => undefined, network)).toBe(
      "network-html",
    );
    expect(
      await resolveNavigation(async () => {
        throw new Error("CacheStorage unavailable");
      }, network),
    ).toBe("network-html");
  });

  it("пробрасує помилку мережі далі (її ловить setCatchHandler)", async () => {
    await expect(
      resolveNavigation(
        async () => undefined,
        async () => {
          throw new Error("offline");
        },
      ),
    ).rejects.toThrow("offline");
  });
});

describe("NAVIGATION_DENYLIST", () => {
  const denied = (pathAndSearch: string) =>
    NAVIGATION_DENYLIST.some((re) => re.test(pathAndSearch));

  it.each([
    "/?module=finyk",
    "/?module=fizruk&action=start_workout",
    "/finyk/budgets",
    "/sign-in?next=/a.b",
    "/welcome",
  ])("оболонка обслуговує %s", (path) => {
    expect(denied(path)).toBe(false);
  });

  it.each([
    "/api/auth/callback/google?code=1",
    "/robots.txt",
    "/exercises/x/0.webp?v=2",
    "/.well-known/security.txt",
    "/.well-known/apple-app-site-association",
    "/_vercel/insights/view",
  ])("оболонка не чіпає %s", (path) => {
    expect(denied(path)).toBe(true);
  });
});
