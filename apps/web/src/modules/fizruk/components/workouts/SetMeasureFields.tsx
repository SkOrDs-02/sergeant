/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Поля часу й дистанції в рядку підходу (`WorkoutSetRow`), у людських
 * одиницях. Зберігання лишається в `durationSec` і `distanceM`.
 *
 * - дистанція: кілометри з комою («5,4»), спільне поле `DistanceKmField`;
 * - час у типі з дистанцією (`distance_time`): одне поле «хв:с», приймає «32»
 *   (32 хв) і «32:15»; роздільник — `:`, `.` або `,` (на цифровій клавіатурі
 *   телефону двокрапки нема);
 * - чистий час (`time`, `weight_time`: планка, віс): секунди, як затвердив
 *   власник; значення від 120 с у плейсхолдері показуються як «2:00».
 *
 * AI-CONTEXT: одне поле «хв:с» замість двох («хв» і «с»): рядок
 * `distance_time` на 360 px і так має № + км + час + RPE (44) + ✓ (44), три
 * поля не лишили б місця цифрам.
 */
import { useState, type Ref } from "react";
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import { Input } from "@shared/components/ui/Input";
import { clampNumericInput } from "@shared/lib/format/numberInput";
import { messages } from "@shared/i18n/uk";
import { MAX_DISTANCE_M, MAX_DURATION_SEC } from "../../lib/numericBounds";
import {
  formatClockMinSec,
  formatSetSecondsBare,
  joinDuration,
} from "../../lib/measureFormat";
import { DistanceKmField, kmToText } from "./DistanceKmField";

/** Класи поля рядка: `px-2`, щоб влазили «20–40» і чотиризначне число. */
export const SET_INPUT_CLASS =
  "bg-bg px-2 text-center font-semibold tabular-nums placeholder:font-normal read-only:opacity-70 read-only:cursor-not-allowed";

const CLOCK_RE = /^(\d{0,4})(?:[:.,](\d{0,2}))?$/;

/** Текст «хв:с» -> секунди зі стелею; `null` - недопустимий текст. */
export function parseClock(
  text: string,
): { sec: number; over: boolean } | null {
  const m = CLOCK_RE.exec(text);
  if (!m) return null;
  const total = joinDuration(Number(m[1] || 0), Number(m[2] || 0));
  return {
    sec: Math.min(total, MAX_DURATION_SEC),
    over: total > MAX_DURATION_SEC,
  };
}

const clockText = (sec: number | undefined): string =>
  sec ? formatClockMinSec(sec) : "";

function ClockField({
  sec,
  readOnly,
  placeholder,
  inputRef,
  describedBy,
  onChange,
  onOverflow,
}: {
  sec: number | undefined;
  readOnly: boolean;
  placeholder: string;
  inputRef: Ref<HTMLInputElement> | undefined;
  describedBy: string | undefined;
  onChange: (sec: number) => void;
  onOverflow: (over: boolean) => void;
}) {
  const mr = messages.fizruk.measureRow;
  const [text, setText] = useState(() => clockText(sec));
  const [lastSec, setLastSec] = useState(sec);
  if (lastSec !== sec) {
    setLastSec(sec);
    // Зовнішня зміна переписує чернетку, відлуння власного вводу ні.
    if ((parseClock(text)?.sec ?? 0) !== (sec ?? 0)) setText(clockText(sec));
  }
  return (
    <Input
      ref={inputRef}
      size="sm"
      className={SET_INPUT_CLASS}
      type="text"
      inputMode="decimal"
      placeholder={placeholder}
      aria-label={mr.clockAriaLabel}
      aria-invalid={describedBy ? true : undefined}
      aria-describedby={describedBy}
      value={text}
      readOnly={readOnly}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const parsed = parseClock(e.target.value);
        if (!parsed) return;
        setText(e.target.value);
        onOverflow(parsed.over);
        onChange(parsed.sec);
      }}
      onBlur={() => {
        setText(clockText(parseClock(text)?.sec));
        onOverflow(false);
      }}
    />
  );
}

export type SetMeasureKind = "time" | "distance";

export interface SetMeasureFieldProps {
  kind: SetMeasureKind;
  /** Тип з дистанцією: час тут вводиться як «хв:с». */
  withDistance: boolean;
  set: WorkoutSet;
  ghostSet: WorkoutSet | null;
  isReadOnly: boolean;
  /** Діапазон плану програми («20–40») для поля секунд без «було». */
  timePlaceholder: string | undefined;
  inputRef: Ref<HTMLInputElement> | undefined;
  /** Id блока помилки, коли стеля цього поля спрацювала. */
  errorId: string | undefined;
  onChangeDuration: ((durationSec: number) => void) | undefined;
  onChangeDistance: ((distanceM: number) => void) | undefined;
  /** Текст помилки стелі або `null`, коли ввід знову в межах. */
  onOverflow: (kind: SetMeasureKind, text: string | null) => void;
}

export function SetMeasureField({
  kind,
  withDistance,
  set,
  ghostSet,
  isReadOnly,
  timePlaceholder,
  inputRef,
  errorId,
  onChangeDuration,
  onChangeDistance,
  onOverflow,
}: SetMeasureFieldProps) {
  const mr = messages.fizruk.measureRow;

  if (kind === "distance") {
    return (
      <div className="min-w-0 flex-1">
        <DistanceKmField
          size="sm"
          className={SET_INPUT_CLASS}
          meters={set.distanceM}
          readOnly={isReadOnly}
          inputRef={inputRef}
          ariaLabel={mr.kmAriaLabel}
          placeholder={ghostSet?.distanceM ? kmToText(ghostSet.distanceM) : ""}
          describedBy={errorId}
          onChange={(m) => onChangeDistance?.(m)}
          onOverflow={(over) =>
            onOverflow(
              "distance",
              over
                ? mr.tooManyKm.replace("{max}", String(MAX_DISTANCE_M / 1000))
                : null,
            )
          }
        />
      </div>
    );
  }

  if (withDistance) {
    const ghostSec = ghostSet?.durationSec;
    return (
      <div className="min-w-0 flex-1">
        <ClockField
          sec={set.durationSec}
          readOnly={isReadOnly}
          placeholder={
            ghostSec ? formatClockMinSec(ghostSec) : mr.clockPlaceholder
          }
          inputRef={inputRef}
          describedBy={errorId}
          onChange={(sec) => onChangeDuration?.(sec)}
          onOverflow={(over) =>
            onOverflow(
              "time",
              over
                ? mr.tooManyClock.replace(
                    "{max}",
                    formatClockMinSec(MAX_DURATION_SEC),
                  )
                : null,
            )
          }
        />
      </div>
    );
  }

  const ghostSec = ghostSet?.durationSec;
  const placeholder =
    ghostSet && ghostSec != null
      ? formatSetSecondsBare(ghostSec)
      : timePlaceholder && !isReadOnly
        ? timePlaceholder
        : "";
  return (
    <div className="min-w-0 flex-1">
      <Input
        ref={inputRef}
        size="sm"
        className={SET_INPUT_CLASS}
        type="number"
        inputMode="numeric"
        placeholder={placeholder}
        min={0}
        max={MAX_DURATION_SEC}
        step={1}
        aria-label={mr.secAriaLabel}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={Number(set.durationSec) || ""}
        readOnly={isReadOnly}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const parsed = clampNumericInput(
            e.target.value,
            Number.MAX_SAFE_INTEGER,
          );
          const over = parsed > MAX_DURATION_SEC;
          onOverflow(
            "time",
            over
              ? mr.tooManySec.replace("{max}", String(MAX_DURATION_SEC))
              : null,
          );
          onChangeDuration?.(Math.floor(Math.min(parsed, MAX_DURATION_SEC)));
        }}
      />
    </div>
  );
}
