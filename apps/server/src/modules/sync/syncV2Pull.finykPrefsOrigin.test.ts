// Виняток із origin-фільтра для `finyk_prefs` живе в SQL `selectPullPage`;
// без нього автор не отримав би злитий знімок свого опа й розійшовся з
// сервером (P1). Тест стереже саме цей рядок.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("syncV2Pull: finyk_prefs повертається автору", () => {
  it("origin-фільтр має виняток для finyk_prefs", () => {
    const src = readFileSync(
      new URL("./syncV2Pull.ts", import.meta.url),
      "utf8",
    );
    expect(src).toMatch(
      /origin_device_id IS DISTINCT FROM \$3 OR table_name = 'finyk_prefs'/,
    );
  });
});
