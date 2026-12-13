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
    await waitFor(() => expect(write).toHaveBeenCalledWith(RECORD));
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
    render(<Harness spec={ATTACHMENT_KIND_SPECS.workout} />);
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
});
