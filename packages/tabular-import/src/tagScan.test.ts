import { expect, it } from "vitest";

import { scanElements } from "./tagScan.js";

it("залишає завершений рядок, якщо файл обірвався посеред наступного тега", () => {
  const rows = [...scanElements('<row id="1">A</row><row id="2"', /<(row)\b/g)];
  expect(rows).toEqual([
    { name: "row", attrs: ' id="1"', body: "A", start: 0, end: 19 },
  ]);
});

it("ітератори можуть використовувати той самий регексп незалежно", () => {
  const tag = /<(row)\b/g;
  const first = scanElements("<row>1</row><row>2</row>", tag);
  const second = scanElements("<row>A</row><row>B</row>", tag);
  expect(first.next().value).toMatchObject({ body: "1" });
  expect(second.next().value).toMatchObject({ body: "A" });
  expect(first.next().value).toMatchObject({ body: "2" });
  expect(second.next().value).toMatchObject({ body: "B" });
  expect(first.next().done).toBe(true);
  expect(second.next().done).toBe(true);
});
