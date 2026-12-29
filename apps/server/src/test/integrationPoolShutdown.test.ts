/** Status: Active. Перевірка завершення з’єднань інтеграційного пулу. */
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { trackIntegrationPoolShutdown } from "./integrationPoolShutdown.js";

function mockPool() {
  return Object.assign(new EventEmitter(), {
    end: vi.fn().mockResolvedValue(undefined),
  });
}

it("чекає видалення всіх активних клієнтів після pool.end", async () => {
  const pool = mockPool();
  const close = trackIntegrationPoolShutdown(pool);
  const first = {};
  const second = {};
  pool.emit("connect", first);
  pool.emit("connect", second);

  const completed = vi.fn();
  const closing = close().then(completed);
  await setImmediate();
  expect(pool.end).toHaveBeenCalledOnce();
  expect(completed).not.toHaveBeenCalled();

  pool.emit("remove", first);
  await setImmediate();
  expect(completed).not.toHaveBeenCalled();

  pool.emit("remove", second);
  await closing;
  expect(completed).toHaveBeenCalledOnce();
});

it("відразу закриває пул, якщо всі з’єднання вже видалені", async () => {
  const pool = mockPool();
  const close = trackIntegrationPoolShutdown(pool);
  const client = {};
  pool.emit("connect", client);
  pool.emit("remove", client);

  await close();
  expect(pool.end).toHaveBeenCalledOnce();
});
