import { describe, expect, it } from "vitest";
import { WORKOUTS_STORAGE_KEY } from "@sergeant/fizruk-domain/constants";
import { serializeWorkoutsToStorage } from "@sergeant/fizruk-domain/lib/backupSerialization";
import { readZipText } from "@shared/lib/files/zip";
import {
  buildDataArchive,
  countFinykSections,
  readArchiveBackup,
  type ArchivePayload,
} from "./dataArchive";

const PAYLOAD: ArchivePayload = {
  kind: "hub-backup",
  schemaVersion: 2,
  exportedAt: "2026-12-25T10:00:00.000Z",
  finyk: {
    budgets: [
      { id: "l", type: "limit", categoryId: "food", limit: 8000 },
      { id: "g", type: "goal", name: "Море", targetAmount: 40000 },
    ],
    subscriptions: [
      {
        id: "s",
        name: "=Музика",
        billingDay: 27,
        currency: "UAH",
        expectedAmount: 14900,
      },
    ],
    manualAssets: [{ id: "a", name: "Готівка", amount: 500, currency: "USD" }],
    manualDebts: [
      { id: "d", name: "Олені", totalAmount: 3000, linkedTxIds: [] },
    ],
    receivables: [],
    customCategories: [{ id: "custom_1", label: "Собака" }],
    merchantRules: [],
    txTags: { t1: ["відпустка"], t2: ["відпустка"] },
  },
  nutrition: {
    data: {
      log: {
        "2026-12-24": {
          meals: [
            {
              id: "m",
              name: "Борщ, з хлібом",
              time: "13:10",
              mealType: "lunch",
              macros: { kcal: 420, protein_g: 14, fat_g: 12, carbs_g: null },
            },
          ],
        },
      },
    },
  },
  fizruk: {
    data: {
      [WORKOUTS_STORAGE_KEY]: serializeWorkoutsToStorage([
        {
          id: "w",
          startedAt: "2026-12-20T12:00:00.000Z",
          endedAt: "2026-12-20T13:00:00.000Z",
          items: [
            {
              id: "i",
              exerciseId: "squat",
              nameUk: "Присід",
              type: "strength",
              musclesPrimary: [],
              musclesSecondary: [],
              sets: [
                { weightKg: 60, reps: 8 },
                { weightKg: 62.5, reps: 6 },
              ],
            },
          ],
          groups: [],
          note: "",
        },
      ] as never),
    },
  },
  routine: {
    data: {
      habits: [{ id: "h", name: "Вода" }],
      completions: { h: ["2026-12-23", "2026-12-24"] },
    },
  },
};

const build = (payload = PAYLOAD, operationsCsv: string | null = "Дата") =>
  buildDataArchive({ payload, operationsCsv, transactions: [] });
const lines = async (zip: Uint8Array<ArrayBuffer>, name: string) =>
  (await readZipText(zip, (n) => n === name))?.split("\n");

describe("архів «Зберегти все»", () => {
  it("кладе читабельні таблиці Фініка", async () => {
    const zip = build();
    expect(await lines(zip, "Фінік/Ліміти й цілі.csv")).toEqual([
      'Тип,Назва,"Сума, ₴","Поповнено вручну, ₴",Період або строк',
      expect.stringMatching(/^Ліміт,.+,8000,,щомісяця$/),
      "Ціль,Море,40000,0,",
    ]);
    // Без BOM Excel читає UTF-8 як Windows-1251 (розпакувальник його зʼїдає).
    expect(Buffer.from(zip).includes("\uFEFFТип,Назва")).toBe(true);
    // Сума з копійок у гривні, формула в назві знешкоджена.
    expect((await lines(zip, "Фінік/Регулярні платежі.csv"))?.[1]).toBe(
      "'=Музика,27,щомісяця,149,UAH",
    );
    const assets = await lines(zip, "Фінік/Активи й борги.csv");
    expect(assets?.[1]).toBe("Актив,Готівка,500,,USD,");
    expect(assets?.[2]).toBe("Борг,Олені,3000,3000,UAH,");
    expect(await lines(zip, "Фінік/Категорії, правила й теги.csv")).toEqual([
      "Тип,Назва,Категорія",
      "Категорія,Собака,",
      "Тег,відпустка,",
    ]);
  });

  it("кладе Їжу, Фізрук і Рутину рядком на запис", async () => {
    const zip = build();
    expect((await lines(zip, "Їжа/Прийоми їжі.csv"))?.[1]).toBe(
      '2026-12-24,13:10,Обід,"Борщ, з хлібом",,420,14,12,',
    );
    expect((await lines(zip, "Фізрук/Тренування.csv"))?.slice(1)).toEqual([
      "2026-12-20,Присід,1,60,8,,,",
      "2026-12-20,Присід,2,62.5,6,,,",
    ]);
    expect((await lines(zip, "Рутина/Відмітки.csv"))?.slice(1)).toEqual([
      "2026-12-24,Вода",
      "2026-12-23,Вода",
    ]);
  });

  it("порожніх таблиць не кладе", async () => {
    const zip = build({ ...PAYLOAD, finyk: {}, nutrition: undefined }, null);
    for (const name of [
      "Фінік/Операції.csv",
      "Фінік/Ліміти й цілі.csv",
      "Їжа/Прийоми їжі.csv",
    ]) {
      expect(await lines(zip, name)).toBeUndefined();
    }
  });

  it("файл відновлення повертається рівно тим самим", async () => {
    const raw = await readArchiveBackup(new Blob([build()]));
    expect(JSON.parse(raw ?? "")).toEqual(PAYLOAD);
  });

  it("рахує записи для «Що буде в архіві»", () => {
    expect(countFinykSections(PAYLOAD.finyk)).toEqual({
      plans: 3,
      assets: 2,
      own: 2,
    });
    expect(countFinykSections(undefined)).toEqual({
      plans: 0,
      assets: 0,
      own: 0,
    });
  });
});
