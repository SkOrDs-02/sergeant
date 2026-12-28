/** @vitest-environment jsdom */
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentRecord } from "@sergeant/shared";
import { Sheet } from "@shared/components/ui/Sheet";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";
import type { AttachmentCardState } from "./attachmentTypes";
import { WorkoutReviewEditor } from "./WorkoutReviewEditor";

type WorkoutRecord = Extract<AttachmentRecord, { kind: "workout" }>;

function record(rpe: number | null = null): AttachmentRecord {
  return {
    id: "r0",
    kind: "workout",
    sourceApp: "GymUp",
    files: [0],
    confidence: 0.9,
    status: "ok",
    checks: [],
    data: {
      date: "2026-12-26",
      startTime: null,
      durationSec: null,
      shownTotals: null,
      exercises: [
        {
          nameSource: "Шраги в машине Смита",
          catalogId: "shrugs",
          matchConfidence: 0.6,
          shownTotals: null,
          sets: [
            {
              weight: 20,
              reps: 12,
              durationSec: null,
              distanceM: null,
              setType: null,
              rpe,
              file: 0,
            },
          ],
        },
      ],
    },
  };
}

/** Картка після останньої правки. */
const latest: { card: AttachmentCardState | null } = { card: null };

function Harness({ initial }: { initial: AttachmentRecord }) {
  const [card, setCard] = useState<AttachmentCardState>({
    record: initial,
    state: "pending",
    reviewed: false,
  });
  return (
    <WorkoutReviewEditor
      card={card}
      onChange={(patch) => {
        latest.card = { ...card, ...patch };
        setCard(latest.card);
      }}
    />
  );
}

const exercise = () =>
  (latest.card!.record as WorkoutRecord).data!.exercises[0]!;

function openPicker() {
  fireEvent.click(
    screen.getByRole("button", { name: /^Вправа для «Шраги в машине Смита»/ }),
  );
  return screen.getByRole("dialog");
}

beforeEach(() => {
  latest.card = null;
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});

describe("WorkoutReviewEditor", () => {
  // Chromium і jsdom не відтворюють власну ширину поля дати в WebKit, тож
  // пін стоїть на класовому контракті DateField / TimeField.
  it("поля дати й початку не розпирають аркуш на iOS", () => {
    render(<Harness initial={record()} />);
    for (const label of ["Дата", "Початок"]) {
      expect(screen.getByLabelText(label).className).toContain(
        "[min-inline-size:0]",
      );
    }
  });

  it("важкість підписана словами, а в запис іде число", () => {
    render(<Harness initial={record()} />);
    const effort = screen.getByLabelText(/Важкість підходу 1/);
    expect(
      within(effort)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Без позначки",
      "Розминка",
      "Легко (RPE 6)",
      "Помірно (RPE 7)",
      "Важко (RPE 8)",
      "Дуже важко (RPE 9)",
      "Межа (RPE 10)",
    ]);
    fireEvent.change(effort, { target: { value: "8" } });
    expect(exercise().sets[0]!.rpe).toBe(8);
  });

  it("дробова оцінка з екрана видна, а не «Без позначки»", () => {
    render(<Harness initial={record(7.5)} />);
    const effort = screen.getByLabelText(
      /Важкість підходу 1/,
    ) as HTMLSelectElement;
    expect(effort.selectedOptions[0]!.textContent).toBe("Помірно (RPE 7,5)");
  });

  it("аркуш вправи пропонує схожі за назвою й міняє вибір", () => {
    render(<Harness initial={record()} />);
    const dialog = openPicker();
    const similar = within(dialog).getByRole("region", {
      name: "Схожі за назвою",
    });
    fireEvent.click(
      within(similar).getByRole("button", { name: "Шраги у тренажері Сміта" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(exercise()).toMatchObject({
      catalogId: "smith_shrug",
      matchConfidence: 1,
    });
  });

  it("Escape закриває лише аркуш вправи, фокус вертається на поле", () => {
    const closeReview = vi.fn();
    render(
      <Sheet open onClose={closeReview} title="Перевір перед записом">
        <Harness initial={record()} />
      </Sheet>,
    );
    const field = screen.getByRole("button", {
      name: /^Вправа для «Шраги в машине Смита»/,
    });
    field.focus();
    fireEvent.click(field);
    const picker = screen.getByRole("dialog", { name: "Обери вправу" });
    expect(picker.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Обери вправу" })).toBeNull();
    expect(closeReview).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it("пошук знаходить вправу за англійською назвою", () => {
    render(<Harness initial={record()} />);
    const dialog = openPicker();
    fireEvent.change(within(dialog).getByLabelText("Пошук вправи"), {
      target: { value: "leg press" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Жим ногами в тренажері" }),
    );
    expect(exercise().catalogId).toBe("leg_press");
  });

  it("«Створити нову» прибирає привʼязку до каталогу", () => {
    render(<Harness initial={record()} />);
    fireEvent.click(
      within(openPicker()).getByRole("button", {
        name: "Створити нову: Шраги в машине Смита",
      }),
    );
    expect(exercise()).toMatchObject({ catalogId: null, matchConfidence: 1 });
  });
});
