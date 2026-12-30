/**
 * Last validated: 2026-12-30
 * Status: Active
 *
 * Рядок тижня активної програми на екрані «Програми» і «Почати спочатку».
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { messages } from "@shared/i18n/uk";
import type { ProgramWeekView } from "../../hooks/useTrainingProgram";
import { fillWeek } from "../../lib/programWeekText";

const t = messages.fizruk.programWeek;

export function ActiveProgramWeekLine({ week }: { week: ProgramWeekView }) {
  return (
    <p className="text-style-label">
      {week.finished
        ? t.finished
        : [
            fillWeek(t.title, week),
            ...(week.lighter ? [t.lighterInline] : []),
          ].join(" · ")}
    </p>
  );
}

/** До першого тренування починати спочатку нема чого, тож кнопки немає. */
export function RestartProgramButton({ week }: { week: ProgramWeekView }) {
  const [asking, setAsking] = useState(false);
  if (week.done === 0) return null;
  return (
    <>
      <Button variant="text" onClick={() => setAsking(true)}>
        {t.restart}
      </Button>
      <ConfirmDialog
        open={asking}
        title={t.restartTitle}
        description={t.restartDescription}
        confirmLabel={t.restart}
        cancelLabel={t.restartCancel}
        danger={false}
        onConfirm={() => {
          setAsking(false);
          week.restart();
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
