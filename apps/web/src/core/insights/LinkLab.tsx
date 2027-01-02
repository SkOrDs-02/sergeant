/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Дві дії під «Звʼязками»: порівняти обрані величини й перевірити звичку за
 * два тижні. Згорнуті, доки їх не відкрили: рядок пояснює, що там, а ряди не
 * рахуються дарма.
 */
import { useId, useState, type ReactNode } from "react";
import {
  deviceDayKey,
  getActiveModules,
  isActiveModule,
  pluralDays,
} from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Label } from "@shared/components/ui/FormField";
import { Select } from "@shared/components/ui/Select";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { messages } from "@shared/i18n/uk";
import { webKVStore } from "@shared/lib/storage/storage";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { useHubStorageBump } from "../hub/useHubStorageBump";
import { loadRoutineState } from "../../modules/routine/lib/routineStorage";
import {
  MIN_N,
  type DailyMetric,
} from "../lib/chatActions/crossActions/dailySeries";
import {
  median,
  MIN_GROUP_DAYS,
} from "../lib/chatActions/crossActions/dailySeriesStats";
import { CrossModuleLinkCard } from "./CrossModuleLinkCard";
import { formatPoleValue } from "./crossModuleLinkData";
import {
  canCompare,
  COMPARE_METRICS,
  compareHabit,
  compareMetrics,
} from "./customLink";
import {
  doneBefore,
  evaluateTrial,
  MIN_EXTRA_DAYS,
  readTrial,
  saveTrial,
  TRIAL_DAYS,
  TRIAL_METRICS,
  type HabitTrial,
} from "./habitTrial";
import { metricModule } from "./metricModules";

const copy = messages.crossModuleLink;
const T = copy.lab;
const HABIT = "habit:";

const upper = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (raw, key: string) => String(values[key] ?? raw));

/** «звичайний день 320 ₴»: медіана, бо одна оренда зсуває середнє. */
function typical(values: readonly number[], metric: DailyMetric): string {
  return T.typical.replace(
    "{v}",
    copy.metricAverage[metric].replace(
      "{v}",
      formatPoleValue(median(values), metric),
    ),
  );
}

function Field({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{T.choose}</option>
        {children}
      </Select>
    </div>
  );
}

function MetricOptions({ metrics }: { metrics: readonly DailyMetric[] }) {
  return metrics.map((m) => (
    <option key={m} value={m}>
      {upper(copy.metricName[m])}
    </option>
  ));
}

function HabitOptions() {
  return loadRoutineState()
    .habits.filter((h) => !h.archived)
    .map((h) => (
      <option key={h.id} value={`${HABIT}${h.id}`}>
        {h.name}
      </option>
    ));
}

function Line({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-style-body leading-relaxed text-text">
      {children}
    </p>
  );
}

function HabitResult({ id, metric }: { id: string; metric: DailyMetric }) {
  const c = compareHabit(id, metric, deviceDayKey());
  if (!c) return null;
  const counts = { done: c.done.length, missed: c.missed.length };
  if (c.verdict === "early") {
    return (
      <Line>
        {fill(T.habitFew, { ...counts, min: MIN_N, group: MIN_GROUP_DAYS })}
      </Line>
    );
  }
  const verdict = {
    none: T.habitNone,
    higher: fill(T.habitHigher, { higher: copy.metricHigher[metric] }),
    lower: fill(T.habitLower, { lower: copy.metricLower[metric] }),
  }[c.verdict];
  return (
    <Line>
      {verdict}{" "}
      {fill(T.habitSplit, {
        ...counts,
        a: typical(c.done, metric),
        b: typical(c.missed, metric),
      })}
    </Line>
  );
}

function PairResult({ a, b }: { a: DailyMetric; b: DailyMetric }) {
  const result = compareMetrics(a, b, deviceDayKey());
  switch (result.kind) {
    case "few":
      return <Line>{fill(T.few, { n: result.n, min: MIN_N })}</Line>;
    case "flat":
      return <Line>{T.flat}</Line>;
    case "none":
      return (
        <Line>
          {fill(T.none, { days: `${result.n} ${pluralDays(result.n)}` })}
        </Line>
      );
    case "link":
      return (
        <CrossModuleLinkCard
          key={`${a}-${b}`}
          {...result.link}
          headingAs="h3"
        />
      );
  }
}

function Compare({ metrics }: { metrics: readonly DailyMetric[] }) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const habitId = first.startsWith(HABIT) ? first.slice(HABIT.length) : null;
  const a: DailyMetric = habitId ? "habit_rate" : (first as DailyMetric);
  const others = first ? metrics.filter((m) => canCompare(a, m)) : [];
  const b = others.find((m) => m === second);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={T.first} value={first} onChange={setFirst}>
          <optgroup label={T.groupMetrics}>
            <MetricOptions metrics={metrics} />
          </optgroup>
          {metrics.includes("habit_rate") && (
            <optgroup label={T.groupHabits}>
              <HabitOptions />
            </optgroup>
          )}
        </Field>
        {first && (
          <Field label={T.second} value={b ?? ""} onChange={setSecond}>
            <MetricOptions metrics={others} />
          </Field>
        )}
      </div>
      {b &&
        (habitId ? (
          <HabitResult id={habitId} metric={b} />
        ) : (
          <PairResult a={a} b={b} />
        ))}
    </>
  );
}

function TrialForm({
  metrics,
  onStart,
}: {
  metrics: readonly DailyMetric[];
  onStart: (trial: HabitTrial) => void;
}) {
  const [habit, setHabit] = useState("");
  const [metric, setMetric] = useState("");
  const today = deviceDayKey();
  const habits = loadRoutineState().habits.filter((h) => !h.archived);
  if (habits.length === 0) return <Line>{T.trialNoHabits}</Line>;
  const picked = habits.find((h) => `${HABIT}${h.id}` === habit);
  const done = picked ? doneBefore(picked.id, today) : 0;
  const often = done > TRIAL_DAYS - MIN_EXTRA_DAYS;
  const chosen = metrics.find((m) => m === metric);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={T.trialHabit} value={habit} onChange={setHabit}>
          <HabitOptions />
        </Field>
        <Field label={T.trialMetric} value={metric} onChange={setMetric}>
          <MetricOptions metrics={metrics} />
        </Field>
      </div>
      {often && (
        <Line>{fill(T.trialOften, { n: done, days: pluralDays(done) })}</Line>
      )}
      <Button
        disabled={!picked || !chosen || often}
        onClick={() =>
          picked &&
          chosen &&
          onStart({
            habitId: picked.id,
            habitName: picked.name,
            metric: chosen,
            startedOn: today,
          })
        }
      >
        {T.trialStart}
      </Button>
    </>
  );
}

function trialSummary(
  trial: HabitTrial,
  r: ReturnType<typeof evaluateTrial>,
): string[] {
  const { metric } = trial;
  const days = fill(T.trialHabitDays, { n: r.doneDuring, m: r.doneBefore });
  if (r.verdict === "notTested") return [T.trialNotTested, days];
  if (r.verdict === "few") return [T.trialFew, days];
  const groups = fill(T.trialGroups, {
    before: typical(r.before, metric),
    during: typical(r.during, metric),
  });
  if (r.verdict === "none") return [T.trialNone, groups, days];
  const said =
    r.verdict === "higher"
      ? fill(T.trialHigher, { higher: copy.metricHigher[metric] })
      : fill(T.trialLower, { lower: copy.metricLower[metric] });
  return [said, groups, days, T.trialOther];
}

function TrialStatus({
  trial,
  onClear,
}: {
  trial: HabitTrial;
  onClear: () => void;
}) {
  const r = evaluateTrial(trial, deviceDayKey());
  const running = r.verdict === "running";
  return (
    <>
      <p className="text-style-body font-semibold text-text">
        {fill(running ? T.trialRunning : T.trialDone, {
          habit: trial.habitName,
          day: Math.max(1, r.day),
        })}
      </p>
      <Line>
        {running
          ? fill(T.trialRunningBody, {
              n: r.doneDuring,
              days: pluralDays(r.doneDuring),
              date: formatDayKeyUk(r.readyOn, { relative: false }),
            })
          : trialSummary(trial, r).join(" ")}
      </Line>
      <Button variant="outline" size="sm" onClick={onClear}>
        {running ? T.trialStop : T.trialNew}
      </Button>
    </>
  );
}

export default function LinkLab() {
  // Записи змінюються під відкритим екраном, як і у «Звʼязках».
  useDeviceDayKey();
  useHubStorageBump();
  const [trial, setTrial] = useState(readTrial);
  const [open, setOpen] = useState({ compare: false, trial: trial !== null });
  const active = getActiveModules(webKVStore);
  const on = (m: DailyMetric) => isActiveModule(active, metricModule(m));
  const metrics = COMPARE_METRICS.filter(on);
  if (new Set(metrics.map(metricModule)).size < 2) return null;
  const change = (next: HabitTrial | null) => {
    saveTrial(next);
    setTrial(next);
  };
  return (
    <div>
      <DisclosureRow
        title={T.compareTitle}
        caption={T.compareCaption}
        open={open.compare}
        onToggle={() => setOpen((v) => ({ ...v, compare: !v.compare }))}
      >
        {open.compare && <Compare metrics={metrics} />}
      </DisclosureRow>
      {metrics.includes("habit_rate") && (
        <DisclosureRow
          title={T.trialTitle}
          caption={T.trialCaption}
          open={open.trial}
          onToggle={() => setOpen((v) => ({ ...v, trial: !v.trial }))}
        >
          {open.trial &&
            (trial ? (
              <TrialStatus trial={trial} onClear={() => change(null)} />
            ) : (
              <TrialForm metrics={TRIAL_METRICS.filter(on)} onStart={change} />
            ))}
        </DisclosureRow>
      )}
    </div>
  );
}
