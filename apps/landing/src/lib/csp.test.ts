import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Гейт CSP лендінга (аудит безпеки, sec-50). `script-src` тримає лише
 * власний origin і asset-хост PostHog EU, звідки posthog-js 1.399 тягне
 * розширення (heatmaps, web-vitals) для `api_host` = eu.i.posthog.com.
 * Wildcard на зразок `https://*.posthog.com` дозволив би скрипти з будь-якого
 * піддомену PostHog, зокрема чужих проєктів: при HTML-ін'єкції це готовий
 * гаджет. Той самий гейт для вебу: apps/web/src/test/cspMonitoringAllowlist.test.ts.
 */
const VERCEL_JSON = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "vercel.json",
);

interface HeaderBlock {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

function enforcedCsp(): Record<string, string[]> {
  const config = JSON.parse(readFileSync(VERCEL_JSON, "utf8")) as {
    headers: HeaderBlock[];
  };
  const values = config.headers
    .flatMap((block) => block.headers)
    .filter((h) => h.key.toLowerCase() === "content-security-policy")
    .map((h) => h.value);
  expect(values).toHaveLength(1);
  const out: Record<string, string[]> = {};
  for (const raw of values[0]!.split(";")) {
    const [name, ...sources] = raw.trim().split(/\s+/);
    if (name) out[name] = sources;
  }
  return out;
}

describe("landing CSP", () => {
  it("script-src allows only self and the PostHog EU asset host", () => {
    expect(enforcedCsp()["script-src"]).toEqual([
      "'self'",
      "https://eu-assets.i.posthog.com",
    ]);
  });

  it("script-src, default-src and object-src forbid wildcard, bare scheme and unsafe-*", () => {
    const csp = enforcedCsp();
    for (const directive of ["script-src", "default-src", "object-src"]) {
      for (const source of csp[directive] ?? []) {
        expect(source, `${directive}: ${source}`).not.toMatch(
          /\*|^https?:$|^data:$|'unsafe-eval'|'unsafe-inline'/,
        );
      }
    }
  });
});
