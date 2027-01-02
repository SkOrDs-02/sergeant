/**
 * Last validated: 2026-10-23
 * Status: Active
 *
 * Аудит 2026-10-01, data-34: імпорт бекапу спершу перевіряє ВСІ секції без
 * запису і лише потім пише. Тут Рутина і Фізрук справжні (їхні перевірки й
 * форма файлу), замоковані лише точки запису: `persistFinykNormalizedToSqlite`
 * і `dualWriteFizrukState`. Сестра `hubBackup.apply.test.ts` мокає самі
 * перевірки, тож не бачить, чи справжні модулі відхиляють битий файл.
 */
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const persistFinykNormalizedToSqlite = vi.fn(async () => ({
  status: "applied" as const,
  result: { applied: 1, errored: 0, skipped: 0 },
}));
vi.mock("../../modules/finyk/lib/finykBackup", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../modules/finyk/lib/finykBackup")
    >();
  return {
    ...actual,
    persistFinykNormalizedToStorage: vi.fn(),
    persistFinykNormalizedToSqlite: (v: unknown, m: unknown) =>
      (persistFinykNormalizedToSqlite as (...a: unknown[]) => unknown)(v, m),
  };
});

const dualWriteFizrukState = vi.fn(async () => ({
  status: "applied" as const,
  result: { applied: 1, errored: 0, skipped: 0 },
}));
vi.mock(
  "../../modules/fizruk/lib/sqliteWriter/index",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../modules/fizruk/lib/sqliteWriter/index")
      >();
    return {
      ...actual,
      dualWriteFizrukState: (...a: unknown[]) =>
        (dualWriteFizrukState as (...x: unknown[]) => unknown)(...a),
    };
  },
);

// Теплий кеш Фізрука: без нього старий код упирався б у «ще завантажуються»
// ще до розбору зрізів, і тест не відрізнив би «є перевірка» від «немає кешу».
vi.mock("../../modules/fizruk/lib/sqliteReader", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../modules/fizruk/lib/sqliteReader")
    >();
  return {
    ...actual,
    getCachedFizrukSqliteState: () => ({
      ...actual.getCachedFizrukSqliteState(),
      refreshedAt: 1,
    }),
  };
});

vi.mock("./hubBackupReadiness", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./hubBackupReadiness")>();
  return {
    ...actual,
    getHubRestoreModuleBlock: () => null,
  };
});

import { parseRoutineBackupPayload } from "../../modules/routine/lib/routineBackupParse";
import { HUB_BACKUP_KIND, applyHubBackupPayload } from "./hubBackup";

const MEASUREMENTS_KEY = "fizruk_measurements_v1";

function payload(over: Record<string, unknown> = {}) {
  return {
    kind: HUB_BACKUP_KIND,
    schemaVersion: 1,
    finyk: {
      version: 3,
      manualExpenses: [{ id: "e1", amount: 100, description: "Кава" }],
    },
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.clearAllMocks());

describe("applyHubBackupPayload — validate-all до першого запису (data-34)", () => {
  it.each([
    { data: [], label: "масив замість розділу" },
    { data: { habits: {} }, label: "об’єкт замість списку звичок" },
    { data: { categories: "" }, label: "рядок замість списку категорій" },
    { data: { tags: null }, label: "null замість списку тегів" },
    { data: { completionNotes: ["нотатка"] }, label: "масив нотаток" },
    {
      data: { completions: ["2026-12-27"] },
      label: "масив замість журналу відміток",
    },
    {
      data: { completions: { walk: "2026-12-27" } },
      label: "рядок замість списку відміток звички",
    },
    {
      data: { completions: { walk: ["2026-12-27", null] } },
      label: "null серед дат відміток",
    },
  ])("відхиляє $label до заміни будь-якого модуля", async ({ data }) => {
    await expect(
      applyHubBackupPayload(
        payload({ routine: { kind: "hub-routine-backup", data } }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(/Рутини/);
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
  });

  it("відхиляє неможливу дату серед дійсних відміток до заміни", async () => {
    await expect(
      applyHubBackupPayload(
        payload({
          routine: {
            kind: "hub-routine-backup",
            data: {
              habits: [{ id: "walk", name: "Прогулянка" }],
              completions: { walk: ["2026-02-28", "2026-02-29"] },
            },
          },
        }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(/журнал відміток/);
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
  });

  it("відновлює дійсні відмітки з повторами та старі часові мітки звички", () => {
    const restored = parseRoutineBackupPayload({
      kind: "hub-routine-backup",
      data: {
        habits: [
          {
            id: "walk",
            name: "Прогулянка",
            startDate: "2024-02-28T12:00:00.000Z",
            endDate: "2024-03-01T12:00:00.000Z",
          },
        ],
        completions: { walk: ["2024-02-29", "2024-02-28", "2024-02-29"] },
      },
    });
    expect(restored.habits).toMatchObject([
      { id: "walk", startDate: "2024-02-28", endDate: "2024-03-01" },
    ]);
    expect(restored.completions).toEqual({
      walk: ["2024-02-28", "2024-02-29"],
    });
  });

  it("битий зріз Рутини кидає ДО запису Фініка", async () => {
    await expect(
      applyHubBackupPayload(
        payload({
          routine: { kind: "hub-routine-backup", data: { habits: [null] } },
        }),
      ),
    ).rejects.toThrow(/Рутини/);
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
  });

  it("помилка Рутини людська, а не сирий TypeError", async () => {
    const err = await applyHubBackupPayload(
      payload({
        routine: { kind: "hub-routine-backup", data: { habits: [null] } },
      }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toMatch(/Cannot read properties/);
    expect((err as Error).message).toMatch(/[А-Яа-я]/);
  });

  it("обрізаний зріз заміру Фізрука у replace кидає, нічого не записавши", async () => {
    await expect(
      applyHubBackupPayload(
        payload({
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: { [MEASUREMENTS_KEY]: '{"truncated' },
          },
        }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(/Пошкоджений файл: розділ Фізрука «заміри»/);
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
    // Фінік іде раніше за Фізрук у фазі запису: він теж не мав записатись.
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
  });

  it("зріз Фізрука не тієї форми (обʼєкт замість масиву) теж помилка", async () => {
    await expect(
      applyHubBackupPayload(
        payload({
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: { [MEASUREMENTS_KEY]: '{"a":1}' },
          },
        }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(/розділ Фізрука/);
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
  });

  it("секція Фізрука з чужим kind або новішою schemaVersion відхиляється", async () => {
    await expect(
      applyHubBackupPayload(payload({ fizruk: { kind: "other", data: {} } })),
    ).rejects.toThrow(/Фізрука/);
    await expect(
      applyHubBackupPayload(
        payload({
          fizruk: { kind: "fizruk-full-backup", schemaVersion: 2, data: {} },
        }),
      ),
    ).rejects.toThrow("Файл з новішої версії застосунку, онови сторінку");
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
  });

  it("секція Їжі з чужим kind кидає ДО запису Фініка", async () => {
    await expect(
      applyHubBackupPayload(
        payload({ nutrition: { kind: "other", schemaVersion: 1, data: {} } }),
      ),
    ).rejects.toThrow("Некоректний тип бекапу харчування.");
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
  });

  it("schemaVersion:2 кореня відхиляється ДО будь-якого запису", async () => {
    await expect(
      applyHubBackupPayload(payload({ schemaVersion: 2 })),
    ).rejects.toThrow("Файл з новішої версії застосунку, онови сторінку");
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
  });

  it.each([4, 999])(
    "секція Фініка з version:%i відхиляється ДО запису, з поясненням",
    async (version) => {
      await expect(
        applyHubBackupPayload(
          payload({ finyk: { version, manualExpenses: [{ id: "e1" }] } }),
        ),
      ).rejects.toThrow("Файл з новішої версії застосунку, онови сторінку");
      expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
    },
  );

  it("зіпсований елемент масиву Фініка відхиляється ДО запису Фізрука", async () => {
    await expect(
      applyHubBackupPayload(
        payload({
          finyk: { version: 3, manualExpenses: [null, { id: "e1" }] },
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: { [MEASUREMENTS_KEY]: "[]" },
          },
        }),
      ),
    ).rejects.toThrow(/manualExpenses/);
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
  });

  it("необʼєктний елемент зрізу Фізрука кидає ДО запису Фініка", async () => {
    await expect(
      applyHubBackupPayload(
        payload({
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: { [MEASUREMENTS_KEY]: "[1,2]" },
          },
        }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(/Пошкоджений файл: розділ Фізрука «заміри»/);
    expect(persistFinykNormalizedToSqlite).not.toHaveBeenCalled();
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
  });

  it("збій САМОГО запису Фізрука після Фініка називає відновлене і невідновлене", async () => {
    dualWriteFizrukState.mockResolvedValueOnce({
      status: "applied" as const,
      result: { applied: 0, errored: 1, skipped: 0 },
    });
    // Відкату свідомо немає (рішення власника 2026-10-23): Фінік лишається
    // записаним, а текст каже, що саме відновлено, щоб людина повторила імпорт.
    await expect(
      applyHubBackupPayload(
        payload({
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: { [MEASUREMENTS_KEY]: JSON.stringify([{ id: "m1" }]) },
          },
        }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(
      "Відновлено: Фінік. Не вдалось відновити: Фізрук. Спробуй імпорт ще раз.",
    );
    expect(persistFinykNormalizedToSqlite).toHaveBeenCalledTimes(1);
  });

  it("перелічує всі вже відновлені модулі, а сирий збій сховища стає людським текстом", async () => {
    dualWriteFizrukState.mockRejectedValueOnce(
      new DOMException("QuotaExceededError"),
    );
    await expect(
      applyHubBackupPayload(
        payload({
          routine: { kind: "hub-routine-backup", data: { habits: [] } },
          fizruk: {
            kind: "fizruk-full-backup",
            schemaVersion: 1,
            data: { [MEASUREMENTS_KEY]: JSON.stringify([{ id: "m1" }]) },
          },
          nutrition: {
            kind: "hub-nutrition-backup",
            schemaVersion: 1,
            data: {},
          },
        }),
        { mode: "replace" },
      ),
    ).rejects.toThrow(
      "Відновлено: Фінік, Рутина. Не вдалось відновити: Фізрук. Спробуй імпорт ще раз.",
    );
  });

  it("збій першого ж запису лишає власний текст модуля", async () => {
    persistFinykNormalizedToSqlite.mockResolvedValueOnce({
      status: "applied" as const,
      result: { applied: 0, errored: 1, skipped: 0 },
    });
    const err = await applyHubBackupPayload(
      payload({
        fizruk: {
          kind: "fizruk-full-backup",
          schemaVersion: 1,
          data: { [MEASUREMENTS_KEY]: "[]" },
        },
      }),
    ).catch((e: unknown) => e);
    expect((err as Error).message).toBe(
      "Частина даних Фініка не записалась. Спробуй ще раз.",
    );
    expect(dualWriteFizrukState).not.toHaveBeenCalled();
  });

  it("валідний файл і далі застосовується: Фінік і Фізрук пишуться", async () => {
    await applyHubBackupPayload(
      payload({
        fizruk: {
          kind: "fizruk-full-backup",
          schemaVersion: 1,
          data: {
            [MEASUREMENTS_KEY]: JSON.stringify([
              { id: "m1", at: "2026-09-01T08:00:00.000Z", weightKg: 80 },
            ]),
          },
        },
      }),
      { mode: "replace" },
    );
    expect(persistFinykNormalizedToSqlite).toHaveBeenCalledTimes(1);
    expect(dualWriteFizrukState).toHaveBeenCalledTimes(1);
  });
});
