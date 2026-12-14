import { describe, it, expect } from "vitest";
import { SENSITIVE_QUERY_KEY_NAMESPACES } from "@sergeant/shared";

import * as queryKeys from "./queryKeys";

/**
 * Кожна фабрика ключів мусить явно вирішити, чи її кеш можна
 * персистити в IndexedDB (`queryClientPersister.ts`). Нова фабрика без
 * рішення валить цей тест: або додай її namespace у
 * `SENSITIVE_QUERY_KEY_NAMESPACES` (`packages/shared`), або сюди, у
 * список дозволених до персисту, з причиною.
 */
const PERSISTABLE_NAMESPACES: ReadonlySet<string> = new Set([
  // Пошук їжі й штрихкоди: публічні довідкові дані.
  "nutrition",
  // Дані модуля Фінік (баланси відсікає фрагмент `balance`).
  "finyk",
  // Чеки й кошик Сільпо: потрібні офлайн для комори.
  "silpo",
  // Статус push-підписки і VAPID-ключ (публічний).
  "push",
  // Лічильник денних запитів до чату.
  "chat",
  // Превʼю модулів на хабі; профіль ключується userId.
  "hub",
  // Цілі тижня стратегічного режиму.
  "strategic",
]);

function factoryNamespaces(): string[] {
  const namespaces: string[] = [];
  for (const [name, value] of Object.entries(queryKeys)) {
    if (!name.endsWith("Keys")) continue;
    const all = (value as { all?: unknown }).all;
    expect(Array.isArray(all), `${name}.all має бути tuple`).toBe(true);
    const head = (all as unknown[])[0];
    expect(typeof head, `${name}.all[0] має бути рядком`).toBe("string");
    namespaces.push(head as string);
  }
  return namespaces;
}

describe("queryKeys: політика персисту", () => {
  it("знаходить усі фабрики (захист від порожнього проходу)", () => {
    expect(factoryNamespaces().length).toBeGreaterThanOrEqual(13);
  });

  it("кожен namespace фабрики класифіковано рівно один раз", () => {
    for (const ns of factoryNamespaces()) {
      const sensitive = SENSITIVE_QUERY_KEY_NAMESPACES.has(ns);
      const persistable = PERSISTABLE_NAMESPACES.has(ns);
      expect(
        sensitive !== persistable,
        `namespace "${ns}": додай його або в SENSITIVE_QUERY_KEY_NAMESPACES, або в PERSISTABLE_NAMESPACES`,
      ).toBe(true);
    }
  });

  it("AI-памʼять, нагадування з чату і звіт тижня не персистяться", () => {
    expect(
      SENSITIVE_QUERY_KEY_NAMESPACES.has(queryKeys.aiMemoryKeys.all[0]),
    ).toBe(true);
    expect(
      SENSITIVE_QUERY_KEY_NAMESPACES.has(queryKeys.chatReminderKeys.all[0]),
    ).toBe(true);
    expect(
      SENSITIVE_QUERY_KEY_NAMESPACES.has(queryKeys.digestKeys.all[0]),
    ).toBe(true);
  });
});
