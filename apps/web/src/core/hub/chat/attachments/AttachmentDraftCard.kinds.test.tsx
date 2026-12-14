/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { AttachmentCardRecord, AttachmentRecord } from "@sergeant/shared";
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
    const select = await screen.findByLabelText("Категорія");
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
