import { describe, expect, it } from "vitest";
import {
  ASSISTANT_CAPABILITIES,
  groupCapabilitiesByModule,
} from "@sergeant/shared";
import {
  CAPABILITY_FAMILIES,
  groupIntoFamilies,
} from "./assistantCatalogueFamilies";

const byId = new Map(ASSISTANT_CAPABILITIES.map((c) => [c.id, c]));

describe("CAPABILITY_FAMILIES", () => {
  it("кожен id існує в каталозі і належить модулю родини", () => {
    for (const f of CAPABILITY_FAMILIES) {
      for (const id of f.ids) {
        expect(byId.get(id)?.module, `${f.id}: ${id}`).toBe(f.module);
      }
    }
  });

  it("жодна можливість не стоїть у двох родинах", () => {
    const seen = new Set<string>();
    for (const f of CAPABILITY_FAMILIES) {
      for (const id of f.ids) {
        expect(seen.has(id), id).toBe(false);
        seen.add(id);
      }
    }
  });

  it("сторінка показує не більше 30 карток замість повного каталогу", () => {
    const cards = groupCapabilitiesByModule(ASSISTANT_CAPABILITIES).reduce(
      (n, g) => n + groupIntoFamilies(g.capabilities).length,
      0,
    );
    expect(cards).toBeLessThanOrEqual(30);
    expect(ASSISTANT_CAPABILITIES.length).toBeGreaterThan(cards);
  });

  it("жодна можливість не губиться при групуванні", () => {
    const shown = groupCapabilitiesByModule(ASSISTANT_CAPABILITIES).flatMap(
      (g) =>
        groupIntoFamilies(g.capabilities).flatMap((e) =>
          e.kind === "single" ? [e.capability.id] : e.items.map((c) => c.id),
        ),
    );
    expect(new Set(shown).size).toBe(ASSISTANT_CAPABILITIES.length);
  });
});
