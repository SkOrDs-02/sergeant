/**
 * Last validated: 2026-11-19
 * Status: Active
 *
 * Редактор початку й кінця на підсумку ЗАВЕРШЕНОГО тренування (аудит
 * 2026-10-01, data-37). Завершене тренування відкривалось read-only без
 * жодного способу виправити час, тож забута сесія лишалась десятками годин
 * назавжди. Окремо від `WorkoutTimeEditor` (живий `<details>` активної сесії),
 * бо тут кінець не можна очистити (це «розвернуло» б тренування в активне) і
 * правка проходить перевірку: кінець після початку й не в майбутньому.
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { messages } from "@shared/i18n/uk";
import type { Workout } from "@sergeant/fizruk-domain/domain";
import {
  DATETIME_CLASS,
  datetimeLocalValueToIso,
  isoToDatetimeLocalValue,
} from "./activeWorkoutLib";
import { isValidSessionWindow } from "../../lib/sessionDuration";

function localWithSeconds(iso: string) {
  const minute = isoToDatetimeLocalValue(iso);
  if (!minute) return "";
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: datetime-local показує настінний час пристрою, як і isoToDatetimeLocalValue.
  const seconds = new Date(iso).getSeconds();
  return seconds ? minute + ":" + String(seconds).padStart(2, "0") : minute;
}

export interface WorkoutSummaryTimeEditorProps {
  workout: Workout;
  onUpdateTimes: (patch: { startedAt: string; endedAt: string }) => void;
}

export function WorkoutSummaryTimeEditor({
  workout,
  onUpdateTimes,
}: WorkoutSummaryTimeEditorProps) {
  const copy = messages.fizruk.workoutSummary.timeEditor;
  const [draft, setDraft] = useState<{ start: string; end: string } | null>(
    null,
  );
  if (!workout.endedAt) return null;
  const originalStart = localWithSeconds(workout.startedAt);
  const originalEnd = localWithSeconds(workout.endedAt);
  if (!draft) {
    return (
      // Тиха дія рядка (`variant="text"`): `ghost` з `px-5` відсував
      // «Змінити час» на 20 px убік (зйомка 2026-11-18).
      <Button
        variant="text"
        // `-ml-2` знімає власний `px-2` текстової кнопки, щоб підпис стояв
        // на одній вертикалі з заголовком і датою над ним.
        className="mt-1 -ml-2"
        type="button"
        onClick={() => setDraft({ start: originalStart, end: originalEnd })}
      >
        {copy.edit}
      </Button>
    );
  }

  const { start, end } = draft;
  // Незмінені межі зберігають мілісекунди й точний момент при переведенні годинника.
  const startIso =
    start === originalStart
      ? workout.startedAt
      : datetimeLocalValueToIso(start);
  const endIso =
    end === originalEnd ? workout.endedAt : datetimeLocalValueToIso(end);
  const valid = isValidSessionWindow(startIso, endIso);
  return (
    <div className="mt-3 space-y-2 rounded-panel border border-line bg-panelHi p-3">
      <Input
        id="summary-start"
        label={copy.startLabel}
        type="datetime-local"
        step={1}
        className={DATETIME_CLASS}
        value={start}
        onChange={(e) => setDraft({ ...draft, start: e.target.value })}
      />
      <Input
        id="summary-end"
        label={copy.endLabel}
        type="datetime-local"
        step={1}
        className={DATETIME_CLASS}
        value={end}
        onChange={(e) => setDraft({ ...draft, end: e.target.value })}
      />
      {!valid ? (
        <p className="text-style-caption text-danger" role="alert">
          {copy.invalid}
        </p>
      ) : null}
      <Button
        variant="solid"
        tone="neutral"
        className="w-full h-11"
        type="button"
        disabled={!valid}
        onClick={() => {
          if (!startIso || !endIso || !valid) return;
          onUpdateTimes({ startedAt: startIso, endedAt: endIso });
          setDraft(null);
        }}
      >
        {copy.save}
      </Button>
      <Button
        type="button"
        variant="text"
        className="w-full h-11"
        onClick={() => setDraft(null)}
      >
        {messages.actions.cancel}
      </Button>
    </div>
  );
}
