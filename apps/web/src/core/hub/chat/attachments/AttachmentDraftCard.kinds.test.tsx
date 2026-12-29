/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type {
  AttachmentCardRecord,
  AttachmentMealPlan,
  AttachmentRecord,
} from "@sergeant/shared";
import {
  loadDayPlan,
  loadWeekPlan,
} from "../../../../modules/nutrition/lib/planStorage";
import * as fizrukWriter from "../../../../modules/fizruk/lib/sqliteWriter";
import { AttachmentDraftCard } from "./AttachmentDraftCard";
import {
  ATTACHMENT_KIND_SPECS,
  type AttachmentKindSpec,
} from "./attachmentKinds";
import type { AttachmentCardState } from "./attachmentTypes";

vi.mock("../../../lib/chatActions/finykActions/warmCache", () => ({
  FINYK_COLD_CACHE_MESSAGE: "cold",
  warmFinykCache: () => ({ customCategories: [], manualExpenses: [] }),
}));

const gate = vi.hoisted(() => ({ open: false }));
vi.mock("../../../billing", () => ({
  useFeatureGate: () => ({
    requireAccess: () => gate.open,
    paywallOpen: false,
    paywallSurface: "week_plan",
    closePaywall: () => {},
  }),
  PaywallModal: () => null,
}));

const RECEIPT: AttachmentRecord = {
  id: "r1",
  kind: "receipt",
  sourceApp: null,
  files: [0],
  confidence: 0.9,
  status: "ok",
  checks: [],
  data: {
    source: "vision",
    fiscalNum: null,
    store: "АТБ",
    storeTaxId: null,
    purchasedAt: "2026-12-12T10:00:00+02:00",
    totalKopiykas: 12_350,
    items: [
      {
        position: 1,
        name: "Хліб",
        qty: 1,
        priceKopiykas: 12_350,
        sumKopiykas: 12_350,
      },
    ],
    confidence: 0.9,
    rawPayload: {},
  },
} as AttachmentRecord;

const MEAL: AttachmentRecord = {
  id: "r2",
  kind: "meal",
  sourceApp: null,
  files: [1],
  confidence: 0.8,
  status: "ok",
  checks: [],
  data: {
    isFood: false,
    notFoodKind: "animal",
    dishName: "Кіт",
    confidence: 0.9,
    portion: null,
    ingredients: [],
    items: [],
    macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
    questions: [],
  },
};

function Harness({
  spec,
  record,
}: {
  spec: AttachmentKindSpec;
  record: AttachmentCardRecord;
}) {
  const [card, setCard] = useState<AttachmentCardState>({
    record,
    state: "pending",
    reviewed: false,
    writeKey: "key-1",
  });
  return (
    <MemoryRouter>
      <AttachmentDraftCard
        card={card}
        spec={spec}
        onChange={(patch) => setCard((c) => ({ ...c, ...patch }))}
      />
    </MemoryRouter>
  );
}

function mealPlan(days: AttachmentMealPlan["days"]): AttachmentCardRecord {
  return {
    id: "meal-plan",
    kind: "meal_plan",
    sourceApp: null,
    files: [0],
    confidence: 0.9,
    status: "ok",
    checks: [],
    data: { title: null, days },
  };
}

function planDay(label: string, name: string, kcal: number) {
  return { label, meals: [{ name, time: "08:00", kcal, notes: null }] };
}

describe("збереження плану з картки", () => {
  beforeEach(() => {
    localStorage.clear();
    gate.open = false;
  });

  it("день із прийомами та день відпочинку стають денним планом без тижневого доступу", async () => {
    const spec = ATTACHMENT_KIND_SPECS.meal_plan;
    const { unmount } = render(
      <Harness
        spec={spec}
        record={mealPlan([
          { label: "Пн", meals: [] },
          planDay("Вт", "Вівсянка", 350),
        ])}
      />,
    );
    expect(screen.queryByText(/Запис замінить/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(
      await screen.findByText(/Записав раціон як план на день/),
    ).toBeVisible();
    expect(loadDayPlan()?.plan).toMatchObject({
      meals: [{ name: "Вівсянка", type: "breakfast", kcal: 350 }],
      totalKcal: 350,
    });
    expect(loadWeekPlan()).toBeNull();
    unmount();

    render(
      <Harness spec={spec} record={mealPlan([planDay("Ср", "Омлет", 280)])} />,
    );
    expect(
      screen.getByText(/Запис замінить поточний план харчування на день/),
    ).toBeVisible();
    expect(loadDayPlan()?.plan).toMatchObject({
      meals: [{ name: "Вівсянка" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(
      await screen.findByText(/Записав раціон як план на день/),
    ).toBeVisible();
    expect(loadDayPlan()?.plan).toMatchObject({ meals: [{ name: "Омлет" }] });
  });

  it("без доступу не замінює тижневий план, а після підтвердження зберігає новий", async () => {
    const spec = ATTACHMENT_KIND_SPECS.meal_plan;
    gate.open = true;
    const { unmount } = render(
      <Harness
        spec={spec}
        record={mealPlan([
          planDay("Пн", "Вівсянка", 350),
          planDay("Вт", "Омлет", 280),
        ])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(
      await screen.findByText(/Записав раціон як план на тиждень/),
    ).toBeVisible();
    unmount();
    const existing = loadWeekPlan();
    expect(existing?.plan).toMatchObject({
      days: [
        { meals: ["08:00 Вівсянка, 350 ккал"] },
        { meals: ["08:00 Омлет, 280 ккал"] },
      ],
    });

    const replacement = mealPlan([
      planDay("Пн", "Гречка", 310),
      planDay("Вт", "Сирники", 290),
    ]);
    gate.open = false;
    const denied = render(<Harness spec={spec} record={replacement} />);
    expect(
      screen.getByText(/Запис замінить поточний план харчування на тиждень/),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(loadWeekPlan()).toEqual(existing);
    denied.unmount();

    gate.open = true;
    render(<Harness spec={spec} record={replacement} />);
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(
      await screen.findByText(/Записав раціон як план на тиждень/),
    ).toBeVisible();
    expect(loadWeekPlan()?.plan).toMatchObject({
      days: [
        { meals: ["08:00 Гречка, 310 ккал"] },
        { meals: ["08:00 Сирники, 290 ккал"] },
      ],
    });
    expect(loadDayPlan()).toBeNull();
  });

  it("порожній раціон лишає пояснення й не пропонує запис", () => {
    render(
      <Harness
        spec={ATTACHMENT_KIND_SPECS.meal_plan}
        record={mealPlan([{ label: "Пн", meals: [] }])}
      />,
    );
    expect(
      screen.getByText(/у плані не знайшов жодного пункту/i),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
    expect(loadDayPlan()).toBeNull();
    expect(loadWeekPlan()).toBeNull();
  });

  it.each(["training_plan", "meal_plan"] as const)(
    "реєстр %s не записує відсутній або сторонній результат розпізнавання",
    async (kind) => {
      const spec = ATTACHMENT_KIND_SPECS[kind];
      const noData: AttachmentCardRecord = {
        id: "no-plan",
        kind,
        sourceApp: null,
        files: [0],
        confidence: 0,
        status: "quota_exceeded",
        checks: [],
        data: null,
      };
      for (const record of [noData, MEAL]) {
        const card: AttachmentCardState = {
          record,
          state: "pending",
          reviewed: false,
        };
        expect(spec.writeBlocked?.(record)).toBeNull();
        expect(spec.warnings?.(card) ?? []).toEqual([]);
        expect(spec.gate?.(record) ?? null).toBeNull();
        expect(spec.notice?.(record) ?? null).toBeNull();
        await expect(spec.write?.(card, "new")).rejects.toThrow();
      }
    },
  );

  it("план тренувань із непевною вправою пише шаблон після перегляду", async () => {
    const record: AttachmentCardRecord = {
      id: "training-plan",
      kind: "training_plan",
      sourceApp: null,
      files: [0],
      confidence: 0.9,
      status: "ok",
      checks: [],
      data: {
        title: "Силові",
        days: [
          {
            label: "День 1",
            exercises: [
              {
                nameSource: "Жим лежачи",
                catalogId: "bench_press_barbell",
                matchConfidence: 0.4,
                sets: 3,
                reps: "8",
                weight: null,
                notes: null,
              },
            ],
          },
          { label: "Відпочинок", exercises: [] },
        ],
      },
    };
    const write = vi
      .spyOn(fizrukWriter, "triggerFizrukDualWrite")
      .mockImplementation(() => {});
    try {
      const { unmount } = render(
        <Harness
          spec={ATTACHMENT_KIND_SPECS.training_plan}
          record={{
            ...record,
            data: {
              title: null,
              days: [{ label: "Відпочинок", exercises: [] }],
            },
          }}
        />,
      );
      expect(
        screen.getByText(/у плані не знайшов жодного пункту/i),
      ).toBeVisible();
      expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
      unmount();

      render(
        <Harness spec={ATTACHMENT_KIND_SPECS.training_plan} record={record} />,
      );
      expect(screen.getByText("1 вправу перевір")).toBeVisible();
      expect(screen.getByRole("button", { name: "Записати" })).toBeDisabled();
      expect(write).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Переглянути" }));
      expect(await screen.findByText("Жим лежачи: 3 × 8")).toBeVisible();
      fireEvent.click(
        screen.getAllByRole("button", { name: "Закрити" }).at(-1)!,
      );
      fireEvent.click(screen.getByRole("button", { name: "Записати" }));
      expect(
        await screen.findByText("Записав план як шаблон у Фізрук."),
      ).toBeVisible();
      expect(write.mock.calls.at(-1)?.[1].workoutTemplates).toMatchObject([
        { name: "Силові: День 1", exerciseIds: ["bench_press_barbell"] },
      ]);
    } finally {
      write.mockRestore();
    }
  });
});

describe("картки чека й їжі", () => {
  it("чек без суми: причина замість «Записати»", () => {
    const record = {
      ...RECEIPT,
      data: { ...RECEIPT.data, totalKopiykas: 0 },
    } as AttachmentRecord;
    render(<Harness spec={ATTACHMENT_KIND_SPECS.receipt} record={record} />);
    expect(screen.getByText(/не видно суми/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
  });

  it("категорія з аркуша і ключ спроби їдуть у записувач, нотатка лишається", async () => {
    const write = vi.fn().mockResolvedValue("Цей чек уже був у Фініку.");
    render(
      <Harness
        spec={{ ...ATTACHMENT_KIND_SPECS.receipt, write }}
        record={RECEIPT}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Переглянути" }));
    // Аркуш чека ліниво завантажує форму Фініка.
    const select = await screen.findByLabelText(
      "Категорія",
      {},
      { timeout: 10_000 },
    );
    fireEvent.change(select, { target: { value: "food" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Закрити" }).at(-1)!);
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]![0]).toMatchObject({
      options: { category: "food" },
      writeKey: "key-1",
    });
    expect(await screen.findByText("Цей чек уже був у Фініку.")).toBeTruthy();
  });

  it("не їжа: записувати нічого", () => {
    render(<Harness spec={ATTACHMENT_KIND_SPECS.meal} record={MEAL} />);
    expect(screen.getByText(/не їжа/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
  });

  it("тижневий раціон без Pro: «Записати» не пише, примітка про заміну", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const record = {
      id: "r3",
      kind: "meal_plan",
      sourceApp: null,
      files: [2],
      confidence: 0.9,
      status: "ok",
      checks: [],
      data: {
        title: null,
        days: [
          {
            label: "Пн",
            meals: [{ name: "А", time: null, kcal: null, notes: null }],
          },
          {
            label: "Вт",
            meals: [{ name: "Б", time: null, kcal: null, notes: null }],
          },
        ],
      },
    } as AttachmentRecord;
    const spec = {
      ...ATTACHMENT_KIND_SPECS.meal_plan,
      write,
      notice: () => "Замінить план.",
    };
    gate.open = false;
    const { unmount } = render(<Harness spec={spec} record={record} />);
    expect(screen.getByText("Замінить план.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(write).not.toHaveBeenCalled();
    unmount();
    gate.open = true;
    render(<Harness spec={spec} record={record} />);
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  });

  it("таблиця тренувань: одна картка, запис після перевірки вправ", async () => {
    const sets = [
      {
        weight: 100,
        reps: 5,
        durationSec: null,
        distanceM: null,
        setType: null,
        rpe: null,
        file: null,
      },
    ];
    const workout = (date: string) => ({
      date,
      startTime: "18:00",
      durationSec: 3600,
      shownTotals: null,
      exercises: [
        {
          nameSource: "Присід зі шнурком",
          catalogId: null,
          matchConfidence: 0.2,
          shownTotals: null,
          sets,
        },
      ],
    });
    const record: AttachmentCardRecord = {
      id: "t0",
      kind: "workout_table",
      sourceApp: "Strong",
      files: [0],
      confidence: 1,
      status: "ok",
      checks: [],
      data: {
        workouts: [workout("2026-12-01"), workout("2026-12-02")],
        skippedRows: 2,
      },
    };
    const write = vi.fn().mockResolvedValue("Записав у Фізрук тренувань: 2.");
    const spec = { ...ATTACHMENT_KIND_SPECS.workout_table, write };
    render(<Harness spec={spec} record={record} />);
    expect(screen.getByText("Тренувань: 2, підходів: 2")).toBeTruthy();
    expect(screen.getByText("1 вправу перевір")).toBeTruthy();
    expect(
      screen.getByText("Пропустив рядків без дати чи вправи: 2."),
    ).toBeTruthy();
    const save = screen.getByRole("button", { name: "Записати" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });
});
