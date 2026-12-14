import { describe, expect, it } from "vitest";
import {
  findSubscriptionChargeCandidates,
  subscriptionNameTokens,
} from "./subscriptionCandidates";
import { buildFinykFlowSchedule } from "./flowSchedule";
import { normalizeSubscriptionShape } from "./subscriptionUtils";

// 14 грудня 2026, полудень за Києвом.
const NOW = Date.parse("2026-12-14T12:00:00+02:00");
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

const shSystemsNov = {
  id: "tx-nov",
  amount: -8_629,
  time: sec("2026-11-13T23:05:00+02:00"),
  description: "sh.systems",
};
const shSystemsDec = {
  id: "tx-dec",
  amount: -8_629,
  time: sec("2026-12-13T23:07:00+02:00"),
  description: "sh.systems",
};

describe("subscriptionNameTokens", () => {
  it("лишає крапку всередині слова і зрізає розділові знаки по краях", () => {
    expect(subscriptionNameTokens("sh.systems")).toEqual(["sh.systems"]);
    expect(subscriptionNameTokens("«Google One»!")).toEqual(["google", "one"]);
  });

  it("відкидає слова коротші за 3 символи", () => {
    expect(subscriptionNameTokens("TV a Go")).toEqual([]);
  });
});

describe("findSubscriptionChargeCandidates", () => {
  it("підписка без ключового слова бачить нове списання як кандидата «схоже на це»", () => {
    // Сценарій власника: привʼязане листопадове списання, ключового слова немає.
    const sub = {
      id: "s1",
      name: "sh.systems",
      billingDay: 17,
      linkedTxId: "tx-nov",
    };
    const res = findSubscriptionChargeCandidates(
      sub,
      [shSystemsNov, shSystemsDec],
      NOW,
    );
    expect(res).toHaveLength(1);
    expect(res[0]?.tx.id).toBe("tx-dec");
    expect(res[0]?.likely).toBe(true);
    expect(res[0]?.matchedToken).toBe("sh.systems");
  });

  it("вже зіставлене списання не є кандидатом", () => {
    const sub = {
      id: "s1",
      name: "sh.systems",
      keyword: "sh.systems",
      billingDay: 13,
    };
    expect(
      findSubscriptionChargeCandidates(sub, [shSystemsNov, shSystemsDec], NOW),
    ).toEqual([]);
  });

  it("збіг лише назви без суми й дати не робить кандидата «схоже на це»", () => {
    const sub = {
      id: "g",
      name: "Google One",
      billingDay: 20,
      expectedAmount: 9_900,
    };
    const purchase = {
      id: "tx-g",
      amount: -129_900,
      time: sec("2026-12-10T10:00:00+02:00"),
      description: "GOOGLE *Pixel Store",
    };
    const res = findSubscriptionChargeCandidates(sub, [purchase], NOW);
    expect(res).toHaveLength(1);
    expect(res[0]?.likely).toBe(false);
  });

  it("сума й дата без назви дають кандидата без «схоже на це»", () => {
    const sub = {
      id: "x",
      name: "Хостинг",
      billingDay: 16,
      expectedAmount: 20_000,
    };
    const tx = {
      id: "tx-x",
      amount: -20_500,
      time: sec("2026-12-13T09:00:00+02:00"),
      description: "HETZNER ONLINE",
    };
    const res = findSubscriptionChargeCandidates(sub, [tx], NOW);
    expect(res.map((c) => [c.tx.id, c.likely, c.matchedToken])).toEqual([
      ["tx-x", false, null],
    ]);
  });

  it("лише дата не робить кандидата, як і операція поза вікном 40 днів чи дохід", () => {
    const sub = {
      id: "x",
      name: "Хостинг",
      billingDay: 16,
      expectedAmount: 20_000,
    };
    const txs = [
      {
        id: "date-only",
        amount: -500,
        time: sec("2026-12-13T09:00:00+02:00"),
        description: "АТБ",
      },
      {
        id: "old",
        amount: -20_000,
        time: sec("2026-10-12T09:00:00+02:00"),
        description: "Хостинг",
      },
      {
        id: "income",
        amount: 20_000,
        time: sec("2026-12-12T09:00:00+02:00"),
        description: "Хостинг",
      },
    ];
    expect(findSubscriptionChargeCandidates(sub, txs, NOW)).toEqual([]);
  });

  it("не більше трьох, найкращий зверху, «схоже на це» лише в першого", () => {
    const sub = {
      id: "n",
      name: "Netflix",
      billingDay: 16,
      expectedAmount: 38_989,
    };
    const txs = [1, 2, 3, 4].map((d) => ({
      id: `n${d}`,
      amount: -38_989,
      time: sec(`2026-12-0${d + 5}T09:00:00+02:00`),
      description: "NETFLIX.COM",
    }));
    const res = findSubscriptionChargeCandidates(sub, txs, NOW);
    expect(res).toHaveLength(3);
    expect(res.filter((c) => c.likely)).toHaveLength(1);
    expect(res[0]?.likely).toBe(true);
  });

  it("минуломісячне списання не кандидат: воно не закриває поточний цикл", () => {
    // День 17, сьогодні 14.12, оплата 17.11 без привʼязки: грудня ще не було.
    const sub = { id: "s", name: "sh.systems", billingDay: 17 };
    const nov17 = { ...shSystemsNov, time: sec("2026-11-17T10:00:00+02:00") };
    expect(findSubscriptionChargeCandidates(sub, [nov17], NOW)).toEqual([]);
  });

  it("операція, новіша за «зараз» сторінки, теж кандидат", () => {
    const sub = {
      id: "s1",
      name: "sh.systems",
      billingDay: 17,
      linkedTxId: "tx-nov",
    };
    const later = { ...shSystemsDec, time: sec("2026-12-14T18:00:00+02:00") };
    expect(
      findSubscriptionChargeCandidates(sub, [shSystemsNov, later], NOW).map(
        (c) => c.tx.id,
      ),
    ).toEqual(["tx-dec"]);
  });

  it("слово назви збігається лише на початку слова опису", () => {
    const sub = { id: "g", name: "Google One", billingDay: 16 };
    const phone = {
      id: "p",
      amount: -9_900,
      time: sec("2026-12-14T09:00:00+02:00"),
      description: "iPhone Store",
    };
    expect(findSubscriptionChargeCandidates(sub, [phone], NOW)).toEqual([]);
  });

  it("сума в іншій валюті не рахується збігом суми", () => {
    const sub = {
      id: "u",
      name: "Хмара",
      billingDay: 16,
      expectedAmount: 1_000,
      currency: "USD",
    };
    const uah = {
      id: "uah",
      amount: -1_000,
      time: sec("2026-12-14T09:00:00+02:00"),
      description: "Кавʼярня",
      currencyCode: 980,
    };
    expect(findSubscriptionChargeCandidates(sub, [uah], NOW)).toEqual([]);
  });
});

describe("findSubscriptionChargeCandidates: межі циклу", () => {
  it("дата рахується через межу короткого місяця: 28 лютого близько до 1 березня", () => {
    const now = Date.parse("2027-02-28T12:00:00+02:00");
    const sub = { id: "v", name: "VPN", billingDay: 1, expectedAmount: 20_000 };
    const tx = {
      id: "tx-feb",
      amount: -20_000,
      time: sec("2027-02-28T09:00:00+02:00"),
      description: "PADDLE.NET",
    };
    const [c] = findSubscriptionChargeCandidates(sub, [tx], now);
    expect(c?.tx.id).toBe("tx-feb");
    expect(c?.score).toBe(2);
  });

  it("цикл уже закрито зіставленим списанням: кандидатів на наступну дату немає", () => {
    const linked = {
      ...shSystemsDec,
      id: "tx-12",
      time: sec("2026-12-12T10:00:00+02:00"),
    };
    const sub = {
      id: "s",
      name: "sh.systems",
      billingDay: 17,
      linkedTxId: "tx-12",
    };
    expect(
      findSubscriptionChargeCandidates(sub, [linked, shSystemsDec], NOW),
    ).toEqual([]);
  });
});

describe("normalizeSubscriptionShape", () => {
  it("підписка зі старого чату отримує billingDay і expectedAmount", () => {
    const legacy = { id: "c", name: "iCloud", amount: 49.5, dayOfMonth: 20 };
    expect(normalizeSubscriptionShape(legacy)).toMatchObject({
      billingDay: 20,
      expectedAmount: 4_950,
    });
  });

  it("канонічні поля перемагають, і без змін повертається той самий обʼєкт", () => {
    const sub = {
      id: "c",
      billingDay: 5,
      expectedAmount: 100,
      dayOfMonth: 20,
      amount: 49.5,
    };
    expect(normalizeSubscriptionShape(sub)).toBe(sub);
  });

  it("розклад чат-підписки бере її день, а не 1-ше число", () => {
    const legacy = { id: "c", name: "iCloud", amount: 49.5, dayOfMonth: 20 };
    const { subscriptionFlows } = buildFinykFlowSchedule({
      subscriptions: [normalizeSubscriptionShape(legacy)],
      manualDebts: [],
      transactions: [],
      nowMs: NOW,
    });
    expect(subscriptionFlows[0]?.dueDayKey).toBe("2026-12-20");
    expect(subscriptionFlows[0]?.amount).toBe(49.5);
  });
});
