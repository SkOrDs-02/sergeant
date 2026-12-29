import { describe, expect, it } from "vitest";
import { MOBILITY_GROUP } from "../constants.js";
import type { InjurySiteId } from "../data/injurySites.js";
import { pickFresherTemplate } from "./fresherTemplate.js";

const ex = (primary: string, secondary: string[] = [], primaryGroup = "x") => ({
  primaryGroup,
  muscles: { primary: [primary], secondary },
});
const tpl = (
  name: string,
  picks: ReturnType<typeof ex>[],
  lastUsedAt?: string,
) => ({ name, picks, lastUsedAt });
const by = {
  pectoralis_major: { status: "red" },
  triceps: { status: "red" },
  biceps: { status: "yellow" },
  latissimus_dorsi: { status: "green" },
  quadriceps: { status: "green" },
} as const;
const none = new Set<InjurySiteId>();
const chest = [ex("pectoralis_major", ["triceps"])];
const back = tpl("Спина", [ex("latissimus_dorsi")], "2026-12-20");
const legs = tpl("Ноги", [ex("quadriceps")], "2026-12-10");

describe("pickFresherTemplate", () => {
  it("пропонує шаблон без втомлених мʼязів", () => {
    expect(pickFresherTemplate(chest, [back], by, none)).toBe(back);
  });

  it("мовчить, коли запропоновані мʼязи майже відновились", () => {
    expect(pickFresherTemplate([ex("biceps")], [back], by, none)).toBeNull();
  });

  it("мовчить, коли втомлений лише допоміжний мʼяз", () => {
    const row = [ex("latissimus_dorsi", ["triceps"])];
    expect(pickFresherTemplate(row, [legs], by, none)).toBeNull();
  });

  it("відсіює кандидата із втомленим допоміжним мʼязом", () => {
    const dips = tpl("Бруси", [ex("quadriceps", ["triceps"])]);
    expect(pickFresherTemplate(chest, [dips], by, none)).toBeNull();
  });

  it("відсіює кандидата з позначкою болю", () => {
    const sites = new Set<InjurySiteId>(["upper-back"]);
    expect(pickFresherTemplate(chest, [back], by, sites)).toBeNull();
  });

  it("не пропонує саму розтяжку", () => {
    const stretch = tpl("Розтяжка", [ex("quadriceps", [], MOBILITY_GROUP)]);
    expect(pickFresherTemplate(chest, [stretch], by, none)).toBeNull();
  });

  it("спершу менше майже відновлених, далі найдавніший", () => {
    const pull = tpl("Тяга", [ex("latissimus_dorsi", ["biceps"])]);
    expect(pickFresherTemplate(chest, [pull, back, legs], by, none)).toBe(legs);
  });
});
