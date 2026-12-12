// @vitest-environment node
//
// Consumer contract: `POST/GET/DELETE /api/v1/reminders` — одноразові
// нагадування з чату (пуш у заданий момент, міграція 182).
//
// Що фіксує контракт:
//   - `due_at` у запиті йде ISO-8601 з поясом (`+02:00`), у відповіді сервер
//     віддає UTC (`toISOString()`), `id` це uuid-рядок, а не число (таблиця
//     без bigint-колонок, Hard Rule #1 тут не діє).
//   - `push_ready: false` вживається окремою інтеракцією: «збережено, але
//     пушу нікуди йти», чат мусить сказати це людині.
//   - `409 REMINDER_LIMIT` несе стабільний `code`, за яким клієнт відрізняє
//     ліміт активних нагадувань від інших відмов.
//
// Схеми живуть у `@sergeant/shared` (`schemas/reminders.ts`) і реекспортуються
// `endpoints/reminders.ts`: форм руками тут немає (Hard Rule #3).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createRemindersEndpoints } from "../../endpoints/reminders";
import { isApiError } from "../../ApiError";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

const REMINDER_ID = "7b0e4f7a-3c1d-4d6e-9a52-0f6a1c2b3d4e";

const pendingReminder = {
  id: REMINDER_ID,
  body: "Сплатити оренду",
  due_at: "2099-01-09T16:00:00.000Z",
  status: "pending",
  created_at: "2098-12-01T10:00:00.000Z",
  sent_at: null,
};

describe("contract @ POST /api/v1/reminders", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {});

  it("creates a reminder and reports push_ready", async () => {
    await pact
      .addInteraction()
      .given("authenticated user-pact-001 has a push subscription")
      .uponReceiving("a POST /api/v1/reminders request")
      .withRequest("POST", "/api/v1/reminders", (req) => {
        req.headers({
          accept: "application/json",
          "content-type": "application/json",
        });
        req.jsonBody({
          body: "Сплатити оренду",
          due_at: "2099-01-09T18:00:00+02:00",
        });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ reminder: pendingReminder, push_ready: true });
      })
      .executeTest(async (mockServer) => {
        const reminders = createRemindersEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const res = await reminders.create({
          body: "Сплатити оренду",
          due_at: "2099-01-09T18:00:00+02:00",
        });
        expect(res.push_ready).toBe(true);
        expect(res.reminder.id).toBe(REMINDER_ID);
        expect(res.reminder.status).toBe("pending");
        expect(res.reminder.sent_at).toBeNull();
      });
  });

  it("saves without push subscription and says push_ready=false", async () => {
    await pact
      .addInteraction()
      .given("authenticated user-pact-001 has no push subscription")
      .uponReceiving("a POST /api/v1/reminders request (no push)")
      .withRequest("POST", "/api/v1/reminders", (req) => {
        req.headers({
          accept: "application/json",
          "content-type": "application/json",
        });
        req.jsonBody({
          body: "Сплатити оренду",
          due_at: "2099-01-09T16:00:00Z",
        });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ reminder: pendingReminder, push_ready: false });
      })
      .executeTest(async (mockServer) => {
        const reminders = createRemindersEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const res = await reminders.create({
          body: "Сплатити оренду",
          due_at: "2099-01-09T16:00:00Z",
        });
        expect(res.push_ready).toBe(false);
      });
  });

  it("rejects with 409 REMINDER_LIMIT when 50 are pending", async () => {
    await pact
      .addInteraction()
      .given("authenticated user-pact-001 already has 50 pending reminders")
      .uponReceiving("a POST /api/v1/reminders request over the limit")
      .withRequest("POST", "/api/v1/reminders", (req) => {
        req.headers({
          accept: "application/json",
          "content-type": "application/json",
        });
        req.jsonBody({
          body: "Ще одне",
          due_at: "2099-01-09T16:00:00Z",
        });
      })
      .willRespondWith(409, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({
          error: "Забагато активних нагадувань",
          code: "REMINDER_LIMIT",
        });
      })
      .executeTest(async (mockServer) => {
        const reminders = createRemindersEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const err = await reminders
          .create({ body: "Ще одне", due_at: "2099-01-09T16:00:00Z" })
          .catch((e: unknown) => e);
        expect(isApiError(err)).toBe(true);
        if (isApiError(err)) {
          expect(err.status).toBe(409);
          expect((err.body as { code?: string }).code).toBe("REMINDER_LIMIT");
        }
      });
  });
});

describe("contract @ GET /api/v1/reminders", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {});

  it("lists pending reminders ordered by due_at", async () => {
    await pact
      .addInteraction()
      .given("authenticated user-pact-001 has one pending reminder")
      .uponReceiving("a GET /api/v1/reminders?status=pending request")
      .withRequest("GET", "/api/v1/reminders", (req) => {
        req.headers({ accept: "application/json" });
        req.query({ status: "pending" });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ reminders: [pendingReminder] });
      })
      .executeTest(async (mockServer) => {
        const reminders = createRemindersEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const res = await reminders.list({ status: "pending" });
        expect(res.reminders).toHaveLength(1);
        expect(res.reminders[0]?.id).toBe(REMINDER_ID);
        expect(typeof res.reminders[0]?.id).toBe("string");
      });
  });
});

describe(
  "contract @ DELETE /api/v1/reminders/:id",
  CONTRACT_SUITE_OPTIONS,
  () => {
    let pact: PactV4;
    beforeAll(() => {
      pact = createPact();
    });
    afterAll(() => {});

    it("cancels a pending reminder", async () => {
      await pact
        .addInteraction()
        .given("authenticated user-pact-001 has one pending reminder")
        .uponReceiving("a DELETE /api/v1/reminders/:id request")
        .withRequest("DELETE", `/api/v1/reminders/${REMINDER_ID}`, (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            reminder: { ...pendingReminder, status: "cancelled" },
          });
        })
        .executeTest(async (mockServer) => {
          const reminders = createRemindersEndpoints(
            createHttpClient({ baseUrl: mockServer.url }),
          );
          const res = await reminders.cancel(REMINDER_ID);
          expect(res.reminder.status).toBe("cancelled");
        });
    });

    it("answers 409 REMINDER_ALREADY_SENT for a delivered reminder", async () => {
      await pact
        .addInteraction()
        .given("authenticated user-pact-001 has one already sent reminder")
        .uponReceiving("a DELETE /api/v1/reminders/:id request (sent)")
        .withRequest("DELETE", `/api/v1/reminders/${REMINDER_ID}`, (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(409, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            error: "Нагадування вже надіслано",
            code: "REMINDER_ALREADY_SENT",
          });
        })
        .executeTest(async (mockServer) => {
          const reminders = createRemindersEndpoints(
            createHttpClient({ baseUrl: mockServer.url }),
          );
          const err = await reminders
            .cancel(REMINDER_ID)
            .catch((e: unknown) => e);
          expect(isApiError(err) && err.status).toBe(409);
        });
    });
  },
);
