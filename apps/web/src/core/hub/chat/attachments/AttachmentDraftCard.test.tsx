/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { AttachmentRecord } from "@sergeant/shared";
import { AttachmentDraftCard } from "./AttachmentDraftCard";
import {
  ATTACHMENT_KIND_SPECS,
  type AttachmentKindSpec,
} from "./attachmentKinds";
import type { AttachmentCardState } from "./attachmentTypes";

const RECORD: AttachmentRecord = {
  id: "r0",
  kind: "workout",
  sourceApp: "GymUp",
  files: [0],
  confidence: 0.9,
  status: "ok",
  checks: [
    {
      code: "total_tonnage",
      ok: false,
      expected: 6600,
      actual: 6500,
      exerciseIndex: null,
    },
  ],
  data: {
    date: "2026-11-30",
    startTime: null,
    durationSec: null,
    shownTotals: null,
    exercises: [
      {
        nameSource: "Жим лежачи",
        catalogId: "bench_press_barbell",
        matchConfidence: 0.9,
        shownTotals: null,
        sets: [
          {
            weight: 60,
            reps: 10,
            durationSec: null,
            distanceM: null,
            setType: null,
            rpe: 7,
            file: 0,
          },
        ],
      },
    ],
  },
};

function Harness({
  spec,
  record = RECORD,
}: {
  spec: AttachmentKindSpec;
  record?: AttachmentRecord;
}) {
  const [card, setCard] = useState<AttachmentCardState>({
    record,
    state: "pending",
    reviewed: false,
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

const { write: _writer, ...withoutWriter } = ATTACHMENT_KIND_SPECS.workout;

describe("AttachmentDraftCard", () => {
  it("підсумок, що не зійшовся, блокує «Записати» до перегляду", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    render(<Harness spec={{ ...ATTACHMENT_KIND_SPECS.workout, write }} />);

    expect(screen.getByText("30.11, вправ: 1, підходів: 1")).toBeTruthy();
    const save = screen.getByRole("button", { name: "Записати" });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Переглянути" }));
    expect(await screen.findByText(/Загальний тоннаж/)).toBeTruthy();
    expect((save as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(save);
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ record: RECORD }),
        "new",
      ),
    );
    expect(await screen.findByText("Записано")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
  });

  it("записана картка після перезавантаження не пропонує записати вдруге", () => {
    const write = vi.fn();
    render(
      <MemoryRouter>
        <AttachmentDraftCard
          card={{ record: RECORD, state: "saved", reviewed: true }}
          spec={{ ...ATTACHMENT_KIND_SPECS.workout, write }}
          onChange={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Записано")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
  });

  it("без записувача чесно каже, що записати ще не вміє", () => {
    render(<Harness spec={withoutWriter} />);
    expect(screen.queryByRole("button", { name: "Записати" })).toBeNull();
    expect(screen.getByText(/ще не вмію/)).toBeTruthy();
  });

  it("вичерпане відро показує ліміт замість даних", () => {
    render(
      <Harness
        spec={ATTACHMENT_KIND_SPECS.workout}
        record={{ ...RECORD, status: "quota_exceeded", data: null }}
      />,
    );
    expect(screen.getByText(/Ліміт розпізнавань/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Переглянути" })).toBeNull();
  });

  it("помилка запису лишає картку чернеткою", async () => {
    const write = vi.fn().mockRejectedValue(new Error("boom"));
    render(
      <Harness
        spec={{ ...ATTACHMENT_KIND_SPECS.workout, write }}
        record={{ ...RECORD, checks: [] }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Записати" })).toBeTruthy();
  });

  it("попередження типу блокує «Записати» так само, як підсумки", () => {
    const write = vi.fn();
    render(
      <Harness
        spec={{
          ...ATTACHMENT_KIND_SPECS.workout,
          write,
          warnings: () => ["1 вправу перевір"],
        }}
        record={{ ...RECORD, checks: [] }}
      />,
    );
    expect(screen.getByText("1 вправу перевір")).toBeTruthy();
    const save = screen.getByRole("button", { name: "Записати" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Переглянути" }));
    expect((save as HTMLButtonElement).disabled).toBe(false);
  });

  it("дубль: картка пропонує доповнити наявне або записати окремо", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    render(
      <Harness
        spec={{
          ...ATTACHMENT_KIND_SPECS.workout,
          write,
          duplicate: () => ({
            text: "За 30.11 уже є тренування з цими вправами.",
            canMerge: true,
            logged: false,
          }),
        }}
        record={{ ...RECORD, checks: [] }}
      />,
    );
    expect(screen.getByText(/уже є тренування/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Записати окремо" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Доповнити наявне" }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ record: { ...RECORD, checks: [] } }),
        "merge",
      ),
    );
  });

  it("точна копія: доповнення немає, «Не записувати» закриває картку", () => {
    const write = vi.fn();
    render(
      <Harness
        spec={{
          ...ATTACHMENT_KIND_SPECS.workout,
          write,
          duplicate: () => ({
            text: "Це тренування за 30.11 уже внесено.",
            canMerge: false,
            logged: true,
          }),
        }}
        record={{ ...RECORD, checks: [] }}
      />,
    );
    expect(screen.getByText(/уже внесено/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Доповнити наявне" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Записати окремо" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Не записувати" }));
    expect(screen.getByText("Не записано")).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });

  it("правка важкості в аркуші їде в записувач", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    render(
      <Harness
        spec={{
          ...ATTACHMENT_KIND_SPECS.workout,
          write,
          duplicate: () => null,
        }}
        record={{ ...RECORD, checks: [] }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Переглянути" }));
    const effort = await screen.findByLabelText(/Важкість підходу 1/);
    expect((effort as HTMLSelectElement).value).toBe("7");
    fireEvent.change(effort, { target: { value: "warmup" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Закрити" }).at(-1)!);
    fireEvent.click(await screen.findByRole("button", { name: "Записати" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    const sent = (write.mock.calls[0]![0] as { record: AttachmentRecord })
      .record;
    const sentSet =
      sent.kind === "workout" ? sent.data?.exercises[0]?.sets[0] : null;
    expect(sentSet).toMatchObject({ setType: "warmup", rpe: null });
  });
});
