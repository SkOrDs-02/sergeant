// @vitest-environment node
//
// Consumer contract: `GET /api/v1/me` — auth-protected "who am I"
// endpoint used by every persona's shell on app boot to resolve the
// active user.
//
// Why this contract: covers the simplest auth-protected READ shape and
// `MeResponseSchema` from `@sergeant/shared`. If this drifts, every
// surface (web, mobile, openclaw front-end if it ever grows one)
// breaks at app-start.
//
// Also covers two Stage-2 (pre-beta schema-debt audit) additions, both
// re-exported verbatim from `@sergeant/shared` per Hard Rule #3:
//
//   - `GET/PATCH /api/v1/me/preferences` — new `healthDataConsent` field
//     (GDPR Art. 9 explicit consent, migration 111). Default `false`.
//     Plus `activeModules` (migration 116, browser audit 2026-08-05
//     finding B2): a three-state field — `null` / `[]` / ordered array —
//     where the client default is `null`, not `[]`.
//   - `GET/PUT /api/v1/me/profile` — write-through profile/biometrics blob
//     (migration 115, NOT oplog-sync). "Defaults, not 404":
//     `{ profile: {}, updatedAt: null }` for a brand-new user.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createMeEndpoints } from "../../endpoints/me";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

describe("contract @ GET /api/v1/me", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {
    // PactV4.executeTest auto-writes the merged pact on each successful
    // interaction; nothing to do here. Hook kept for symmetry / future
    // teardown.
  });

  it("returns MeResponse for an authenticated session (hub/shell persona)", async () => {
    await pact
      .addInteraction()
      .given("an authenticated session for user-pact-001 exists")
      .uponReceiving("a GET /api/v1/me request")
      .withRequest("GET", "/api/v1/me", (req) => {
        req.headers({ accept: "application/json" });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({
          user: {
            id: "user-pact-001",
            email: "pact-consumer@sergeant.test",
            name: "Pact Consumer",
            image: null,
            emailVerified: true,
            createdAt: "2026-01-15T08:30:00.000Z",
          },
        });
      })
      .executeTest(async (mockServer) => {
        const http = createHttpClient({ baseUrl: mockServer.url });
        const me = createMeEndpoints(http);
        const res = await me.get();
        expect(res.user.id).toBe("user-pact-001");
        expect(res.user.emailVerified).toBe(true);
        expect(res.user.createdAt).toBe("2026-01-15T08:30:00.000Z");
      });
  });
});

describe(
  "contract @ GET /api/v1/me/preferences",
  CONTRACT_SUITE_OPTIONS,
  () => {
    let pact: PactV4;
    beforeAll(() => {
      pact = createPact();
    });
    afterAll(() => {});

    it("includes healthDataConsent for a user who has explicitly consented", async () => {
      await pact
        .addInteraction()
        .given(
          "user-pact-001 has opted into health-adjacent data processing (GDPR Art. 9)",
        )
        .uponReceiving("a GET /api/v1/me/preferences request (consented)")
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: false,
            aiMemory: true,
            pushNotifications: true,
            sergeantNudges: false,
            // Міграція 148: стеля нагадувань на добу. Не дефолтне значення
            // навмисно, щоб реплей провайдера довів, що число їде з колонки,
            // а не з фолбеку серіалізатора.
            pushDailyCap: 3,
            healthDataConsent: true,
            // Міграція 189: згода на збір фото для навчання моделі. Дефолт
            // колонки `true`, тож `false` доводить, що значення їде з неї.
            aiTrainingConsent: false,
            // Явний `null`, а не відсутнє поле: після міграції 116
            // серіалізатор `dataRights.ts` ВЗАВЖДИ віддає ключ
            // `activeModules`, і саме ця інтеракція реплеїться проти
            // живого хендлера в `apps/server/src/__tests__/contracts/`.
            // Пропуск ключа тут зробив би pact формою pre-116-сервера —
            // рівно той дрейф, який provider-replay і має ловити.
            // Відсутність поля перевіряє окрема legacy-інтеракція нижче.
            activeModules: null,
            // Той самий аргумент, що для `activeModules` вище: після
            // міграції 137 серіалізатор ЗАВЖДИ віддає ключ `hubPrefs`,
            // тож пропуск його тут зробив би pact формою pre-137-сервера.
            hubPrefs: null,
            // Міграція 168: новий сервер віддає ці ключі ЗАВЖДИ, бо веб за
            // їх відсутністю впізнає старий сервер і не шле патч, який той
            // відхилив би `400`. Недефолтні значення навмисно, щоб реплей
            // провайдера довів, що вони їдуть із колонок.
            timeZone: "America/New_York",
            quietHoursEnabled: true,
            quietHoursStartMin: 1380,
            quietHoursEndMin: 420,
            pushMonoTransactions: false,
            // Міграція 175: тумблер push Фініка (ліміт 80/100 %, платіж
            // завтра). Дефолт сервера `true`, тож `false` доводить, що
            // значення їде з колонки.
            pushFinykAlerts: false,
            updatedAt: "2026-08-01T12:00:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          expect(out.healthDataConsent).toBe(true);
          expect(typeof out.healthDataConsent).toBe("boolean");
          expect(out.activeModules).toBeNull();
          expect(out.pushDailyCap).toBe(3);
          expect(out.aiTrainingConsent).toBe(false);
          expect(out.timeZone).toBe("America/New_York");
          expect(out.quietHoursStartMin).toBe(1380);
          expect(out.quietHoursEndMin).toBe(420);
          expect(out.pushMonoTransactions).toBe(false);
          expect(out.pushFinykAlerts).toBe(false);
          expect(typeof out.pushFinykAlerts).toBe("boolean");
        });
    });

    it("defaults healthDataConsent to false when a pre-migration server omits the field", async () => {
      // Rolling-deploy window (web on Vercel, server on Coolify): an old
      // server response is missing the field entirely. The client's
      // `.default(false)` must fill it in rather than throw ZodError, same
      // "defaults, not 404" guarantee as `sergeantNudges`.
      await pact
        .addInteraction()
        .given("user-pact-002 predates the healthDataConsent column")
        .uponReceiving(
          "a GET /api/v1/me/preferences request (legacy server, no healthDataConsent field)",
        )
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: true,
            aiMemory: false,
            pushNotifications: false,
            sergeantNudges: true,
            updatedAt: null,
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          expect(out.healthDataConsent).toBe(false);
          // Той самий rolling-deploy захист для стелі (міграція 148).
          expect(out.pushDailyCap).toBe(2);
          // Поля міграції 168 БЕЗ дефолту: старий сервер = ключа немає.
          expect(out.timeZone).toBeUndefined();
          expect(out.quietHoursEnabled).toBeUndefined();
          expect(out.pushMonoTransactions).toBeUndefined();
          expect(out.pushFinykAlerts).toBeUndefined();
        });
    });

    // Знахідка B2 (частина 2) браузерного аудиту 2026-08-05: вибір
    // модулів переїхав на акаунт (міграція 116 + `active_modules` у
    // серіалізаторі `dataRights.ts`). Контракт мусить закріпити саме
    // три-станову семантику, бо на ній тримається вся поведінка: `null`
    // — «сервер не знає, лиши локальний вибір», `[]` — «вибір є і він
    // порожній», масив — власне вибір у порядку, який зробила людина.
    it("round-trips a non-empty activeModules selection in the user's own order", async () => {
      await pact
        .addInteraction()
        .given("user-pact-003 keeps only nutrition and finyk on the hub")
        .uponReceiving(
          "a GET /api/v1/me/preferences request (activeModules set)",
        )
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: false,
            aiMemory: true,
            pushNotifications: false,
            sergeantNudges: false,
            healthDataConsent: false,
            activeModules: ["nutrition", "finyk"],
            hubPrefs: null,
            updatedAt: "2026-08-05T09:00:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          // Порядок — частина контракту, не деталь: `sanitizePicks`
          // зберігає його на клієнті, `TEXT[]` у 116 — у БД.
          expect(out.activeModules).toEqual(["nutrition", "finyk"]);
        });
    });

    it("keeps an explicitly empty activeModules distinct from an absent one", async () => {
      await pact
        .addInteraction()
        .given("user-pact-004 deliberately turned every module off")
        .uponReceiving(
          "a GET /api/v1/me/preferences request (activeModules empty)",
        )
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: false,
            aiMemory: true,
            pushNotifications: false,
            sergeantNudges: false,
            healthDataConsent: false,
            activeModules: [],
            hubPrefs: null,
            updatedAt: "2026-08-05T09:00:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          expect(out.activeModules).toEqual([]);
          expect(out.activeModules).not.toBeNull();
        });
    });

    // PR-S13 (огляд 2026-09-13, рішення founder-а 2026-09-14): налаштування
    // вигляду хаба переїхали на акаунт (міграція 137 + `hub_prefs` у
    // серіалізаторі). Контракт закріплює ту саму три-станову семантику, що
    // й `activeModules`, бо на ній тримається злиття на буті: `null` —
    // «сервер не знає, лиши локальні», `{}` — «налаштування є і всі
    // дефолтні», обʼєкт — власне налаштування.
    it("round-trips hubPrefs and keeps scalar value types intact", async () => {
      await pact
        .addInteraction()
        .given(
          "user-pact-010 turned calm mode on and hid the motivational line",
        )
        .uponReceiving("a GET /api/v1/me/preferences request (hubPrefs set)")
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: false,
            aiMemory: true,
            pushNotifications: false,
            sergeantNudges: false,
            healthDataConsent: false,
            activeModules: null,
            hubPrefs: { calmMode: true, showMotivational: false },
            updatedAt: "2026-09-14T09:00:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          expect(out.hubPrefs).toEqual({
            calmMode: true,
            showMotivational: false,
          });
          // Тип значення — частина контракту: клієнт кладе його прямо в
          // boolean-проп, тож `"true"` замість `true` зламало б рендер
          // мовчки, а не помилкою.
          expect(typeof out.hubPrefs?.["calmMode"]).toBe("boolean");
        });
    });

    it("keeps an explicitly empty hubPrefs distinct from an absent one", async () => {
      await pact
        .addInteraction()
        .given("user-pact-011 has hub prefs on the account, all at defaults")
        .uponReceiving("a GET /api/v1/me/preferences request (hubPrefs empty)")
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: false,
            aiMemory: true,
            pushNotifications: false,
            sergeantNudges: false,
            healthDataConsent: false,
            activeModules: null,
            hubPrefs: {},
            updatedAt: "2026-09-14T09:00:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          // Різниця, на якій тримається гідратація: `{}` означає «сервер
          // знає», тож локальні значення НЕ доливаються вгору; `null`
          // означає «не знає», і тоді доливаються.
          expect(out.hubPrefs).toEqual({});
          expect(out.hubPrefs).not.toBeNull();
        });
    });

    it("defaults hubPrefs to null when a pre-137 server omits the field", async () => {
      // Той самий rolling-deploy аргумент, що й для `healthDataConsent` і
      // `activeModules`: web на Vercel, сервер на Coolify, і у вікні між
      // деплоями новий клієнт розмовляє зі старим сервером.
      await pact
        .addInteraction()
        .given("user-pact-012 predates the hub_prefs column")
        .uponReceiving(
          "a GET /api/v1/me/preferences request (pre-137 server, no hubPrefs)",
        )
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: false,
            aiMemory: true,
            pushNotifications: false,
            sergeantNudges: false,
            healthDataConsent: false,
            activeModules: null,
            updatedAt: "2026-09-14T09:00:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          expect(out.hubPrefs).toBeNull();
        });
    });

    it("defaults activeModules to null when a pre-116 server omits the field", async () => {
      // Той самий rolling-deploy аргумент, що й для healthDataConsent,
      // але з іншим дефолтом: `null`, НЕ `[]`. Дефолт `[]` сказав би
      // клієнту «людина свідомо вимкнула все» і затер би локальний
      // `hub_onboarding_vibes_v1` — рівно знахідка B2 з іншого боку.
      await pact
        .addInteraction()
        .given("user-pact-005 predates the active_modules column")
        .uponReceiving(
          "a GET /api/v1/me/preferences request (legacy server, no activeModules field)",
        )
        .withRequest("GET", "/api/v1/me/preferences", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            analytics: true,
            aiMemory: false,
            pushNotifications: false,
            sergeantNudges: false,
            healthDataConsent: false,
            updatedAt: null,
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getPreferences();
          expect(out.activeModules).toBeNull();
        });
    });
  },
);

describe(
  "contract @ GET/PUT /api/v1/me/profile",
  CONTRACT_SUITE_OPTIONS,
  () => {
    let pact: PactV4;
    beforeAll(() => {
      pact = createPact();
    });
    afterAll(() => {});

    it("returns the default { profile: {}, updatedAt: null } for a brand-new user", async () => {
      await pact
        .addInteraction()
        .given("user-pact-003 has no user_profile row yet")
        .uponReceiving("a GET /api/v1/me/profile request (new user, no row)")
        .withRequest("GET", "/api/v1/me/profile", (req) => {
          req.headers({ accept: "application/json" });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({ profile: {}, updatedAt: null });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.getProfile();
          expect(out).toEqual({ profile: {}, updatedAt: null });
          expect(out.updatedAt).toBeNull();
        });
    });

    it("PUT roundtrips the profile payload and returns a fresh updatedAt", async () => {
      const storedProfile = { heightCm: 170, weightKg: 62, sex: "f" };
      await pact
        .addInteraction()
        .given("user-pact-003 authenticated session")
        .uponReceiving(
          "a PUT /api/v1/me/profile request with a small biometrics payload",
        )
        .withRequest("PUT", "/api/v1/me/profile", (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({ profile: storedProfile });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            profile: storedProfile,
            updatedAt: "2026-08-01T12:05:00.000Z",
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const me = createMeEndpoints(http);
          const out = await me.updateProfile(storedProfile);
          expect(out.profile).toEqual(storedProfile);
          // `updatedAt` must be a real ISO string, not null/undefined, once a
          // row has been written — mirrors the "defaults, not 404" contract
          // in the opposite direction (row now exists).
          expect(typeof out.updatedAt).toBe("string");
          expect(out.updatedAt).toBe("2026-08-01T12:05:00.000Z");
        });
    });
  },
);
