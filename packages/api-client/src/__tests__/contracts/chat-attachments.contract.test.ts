// @vitest-environment node
//
// Consumer contract: `POST /api/v1/chat/attachments/recognize` (спека
// `docs/work/specs/hubchat-attachments.md`, PR-1). Пачка файлів чату →
// записи конверта `{ id, kind, sourceApp, files, confidence, status, data,
// checks }`. Фіксує три речі, які легко зламати рукописним моком:
//
//   - запис із вичерпаним відром приходить з `status: "quota_exceeded"`,
//     кодом відра й `data: null`, а решта записів пачки лишаються з даними;
//   - `checks[].ok: false` (розбіжність контрольної суми) не відкидає запис;
//   - запис невідомого клієнту типу (новіший сервер) пропускається, а не
//     валить усю відповідь.
//
// Схеми: `AttachmentRecognizeRequestSchema` / `AttachmentRecordSchema` у
// `@sergeant/shared` (`schemas/attachments.ts`); серверний серіалізатор
// `apps/server/src/modules/attachments/recognize.ts` парсить відповідь тією
// самою схемою перед `res.json()` (Hard Rule #3).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createChatEndpoints } from "../../endpoints/chat";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

const PNG_B64 = "iVBORw0KGgoAAAAN" + "A".repeat(120);
// Підпис `%PDF-1.4` у base64 і хвіст: форма запиту, вміст не розбирається.
const PDF_B64 = "JVBERi0xLjQK" + "A".repeat(120);

describe(
  "contract @ POST /api/v1/chat/attachments/recognize",
  CONTRACT_SUITE_OPTIONS,
  () => {
    let pact: PactV4;
    beforeAll(() => {
      pact = createPact();
    });
    afterAll(() => {});

    it("returns a workout draft and a quota-exceeded receipt in one batch", async () => {
      await pact
        .addInteraction()
        .given(
          "authenticated Free-plan user-pact-001 with health consent and an exhausted finyk-vision bucket",
        )
        .uponReceiving("a POST /api/v1/chat/attachments/recognize request")
        .withRequest("POST", "/api/v1/chat/attachments/recognize", (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({
            files: [
              { mime_type: "image/png", data_base64: PNG_B64 },
              { mime_type: "image/png", data_base64: PNG_B64 },
            ],
            today: "2026-12-12",
          });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            records: [
              {
                id: "r0",
                kind: "workout",
                sourceApp: "GymUp",
                files: [0],
                confidence: 0.9,
                status: "ok",
                checks: [
                  {
                    code: "exercise_tonnage",
                    ok: false,
                    expected: 1040,
                    actual: 1000,
                    exerciseIndex: 0,
                  },
                ],
                data: {
                  date: "2026-11-30",
                  startTime: null,
                  durationSec: 3497,
                  exercises: [
                    {
                      nameSource: "Жим штанги лежа",
                      catalogId: "bench_press_barbell",
                      matchConfidence: 0.95,
                      sets: [
                        {
                          weight: 20,
                          reps: 12,
                          durationSec: null,
                          distanceM: null,
                          setType: "warmup",
                          rpe: null,
                          file: 0,
                        },
                      ],
                      shownTotals: { tonnageKg: 1040, reps: null, sets: null },
                    },
                  ],
                  shownTotals: null,
                },
              },
              {
                id: "r1",
                kind: "receipt",
                sourceApp: null,
                files: [1],
                confidence: 0.8,
                status: "quota_exceeded",
                quotaCode: "AI_FINYK_VISION_QUOTA",
                checks: [],
                data: null,
              },
              {
                id: "r2",
                kind: "hologram",
                sourceApp: null,
                files: [1],
                confidence: 0.1,
                status: "ok",
                checks: [],
                data: {},
              },
            ],
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const chat = createChatEndpoints(http);
          const out = await chat.recognizeAttachments({
            files: [
              { mime_type: "image/png", data_base64: PNG_B64 },
              { mime_type: "image/png", data_base64: PNG_B64 },
            ],
            today: "2026-12-12",
          });
          expect(out.records.map((r) => r.kind)).toEqual([
            "workout",
            "receipt",
          ]);
          const [workout, receipt] = out.records;
          expect(workout?.status).toBe("ok");
          expect(workout?.checks[0]?.ok).toBe(false);
          expect(
            workout?.kind === "workout" &&
              workout.data?.exercises[0]?.sets[0]?.setType,
          ).toBe("warmup");
          expect(receipt).toMatchObject({
            status: "quota_exceeded",
            quotaCode: "AI_FINYK_VISION_QUOTA",
            data: null,
          });
        });
    });

    it("rejects a PDF over 10 pages with 400 before the model", async () => {
      await pact
        .addInteraction()
        .given("authenticated user-pact-001 with health consent")
        .uponReceiving(
          "a POST /api/v1/chat/attachments/recognize request with an 11-page PDF",
        )
        .withRequest("POST", "/api/v1/chat/attachments/recognize", (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({
            files: [{ mime_type: "application/pdf", data_base64: PDF_B64 }],
          });
        })
        .willRespondWith(400, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            error: "PDF задовгий: 11 сторінок, можна до 10.",
            code: "PDF_TOO_MANY_PAGES",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const chat = createChatEndpoints(http);
          await expect(
            chat.recognizeAttachments({
              files: [{ mime_type: "application/pdf", data_base64: PDF_B64 }],
            }),
          ).rejects.toMatchObject({
            status: 400,
            body: { code: "PDF_TOO_MANY_PAGES" },
          });
        });
    });

    it("surfaces 403 HEALTH_CONSENT_REQUIRED without consent", async () => {
      await pact
        .addInteraction()
        .given("authenticated user-pact-001 without health consent")
        .uponReceiving(
          "a POST /api/v1/chat/attachments/recognize request without consent",
        )
        .withRequest("POST", "/api/v1/chat/attachments/recognize", (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({
            files: [{ mime_type: "image/png", data_base64: PNG_B64 }],
          });
        })
        .willRespondWith(403, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            error: "Потрібна згода на обробку даних про здоровʼя",
            code: "HEALTH_CONSENT_REQUIRED",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const chat = createChatEndpoints(http);
          await expect(
            chat.recognizeAttachments({
              files: [{ mime_type: "image/png", data_base64: PNG_B64 }],
            }),
          ).rejects.toMatchObject({
            status: 403,
            body: { code: "HEALTH_CONSENT_REQUIRED" },
          });
        });
    });
  },
);
