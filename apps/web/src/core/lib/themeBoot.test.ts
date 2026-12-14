// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Скрипт теми живе inline в `<head>` `index.html`, щоб `.dark` стояв до
// першого кадру. Тут він виконується як є; vitest стартує з кореня `apps/web`.
const INDEX_HTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
const VERCEL_JSON = readFileSync(resolve(process.cwd(), "vercel.json"), "utf8");

function inlineSource(): string {
  const m = /<script data-theme-boot>([\s\S]*?)<\/script>/.exec(INDEX_HTML);
  if (!m?.[1]) throw new Error("inline theme boot script not found");
  return m[1];
}

function stubMedia(matches: Record<string, boolean>): void {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: !!matches[q] }));
}

function run(): DOMTokenList {
  new Function(inlineSource())();
  return document.documentElement.classList;
}

describe("inline theme boot", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
    stubMedia({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("хеш тіла стоїть у CSP index.html і vercel.json", () => {
    const hash = `'sha256-${createHash("sha256").update(inlineSource(), "utf8").digest("base64")}'`;
    expect(INDEX_HTML, `онови хеш на ${hash}`).toContain(hash);
    expect(VERCEL_JSON, `онови хеш на ${hash}`).toContain(hash);
  });

  it("вибір dark ставить .dark", () => {
    localStorage.setItem("hub_theme_v2", "dark");
    const cl = run();
    expect(cl.contains("dark")).toBe(true);
    expect(cl.contains("hc")).toBe(false);
  });

  it("вибір light знімає .dark навіть на темній ОС", () => {
    stubMedia({ "(prefers-color-scheme: dark)": true });
    document.documentElement.classList.add("dark");
    localStorage.setItem("hub_theme_v2", "light");
    expect(run().contains("dark")).toBe(false);
  });

  it("hc іде за схемою ОС і додає .hc", () => {
    stubMedia({ "(prefers-color-scheme: dark)": true });
    localStorage.setItem("hub_theme_v2", "hc");
    const cl = run();
    expect(cl.contains("dark")).toBe(true);
    expect(cl.contains("hc")).toBe(true);
  });

  it("legacy hub_dark_mode_v1 = 1 дає .dark", () => {
    localStorage.setItem("hub_dark_mode_v1", "1");
    expect(run().contains("dark")).toBe(true);
  });

  it("без вибору бере ОС", () => {
    stubMedia({ "(prefers-color-scheme: dark)": true });
    expect(run().contains("dark")).toBe(true);
  });

  it("без вибору й зі світлою ОС лишає світлу", () => {
    expect(run().contains("dark")).toBe(false);
  });
});
