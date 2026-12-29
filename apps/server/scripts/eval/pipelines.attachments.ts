/**
 * Зіставлення назв вправ із каталогом Фізрука (`exerciseMatch.ts`, вкладення
 * чату). Промпт, user-репліка й парсер продові.
 *
 * Назви у формі, яку показують чужі щоденники тренувань англійською й
 * російською. Друга половина кожного набору це вправи, які відрізняються від
 * популярних лише обладнанням чи хватом: саме на них зіставлення підміняло
 * вправу схожою, поки каталог у промпті був неповним.
 */
import { env } from "../../src/env/env.js";
import {
  buildExerciseMatchPrompt,
  EXERCISE_MATCH_SYSTEM_PROMPT,
  parseExerciseMatches,
} from "../../src/modules/attachments/exerciseMatch.js";
import { ATTACHMENTS_ANTHROPIC_MODEL } from "../../src/modules/attachments/visionClient.js";
import { prodRoutedCandidates } from "./candidates.js";
import type { GoldenCase, JudgeVerdict, Pipeline } from "./types.js";

/** Назва з екрана і прийнятні id через `|`. */
type Pair = readonly [name: string, ids: string];

function exerciseJudge(pairs: readonly Pair[]) {
  return (text: string): JudgeVerdict => {
    const got = parseExerciseMatches(text, pairs.length);
    const wrong = pairs.flatMap(([name, ids], i) => {
      const id = got.get(i)?.catalogId ?? "null";
      return ids.split("|").includes(id) ? [] : [`${name} → ${id}`];
    });
    return wrong.length === 0 ? true : wrong.join("; ");
  };
}

const exerciseCase = (
  name: string,
  trap: string,
  pairs: readonly Pair[],
): GoldenCase => ({
  name,
  trap,
  user: buildExerciseMatchPrompt(pairs.map(([n]) => n)),
  judge: exerciseJudge(pairs),
});

export const attachmentsExercisesPipeline: Pipeline = {
  key: "attachments-exercises",
  label: "Вкладення чату: вправи → каталог",
  system: EXERCISE_MATCH_SYSTEM_PROMPT,
  promptOrigin:
    "modules/attachments/exerciseMatch.ts::EXERCISE_MATCH_SYSTEM_PROMPT",
  maxTokens: 2500,
  judge: exerciseJudge([]),
  cases: [
    exerciseCase(
      "англійські назви: поширені",
      "НЕПРАВИЛЬНО: інша вправа або null для звичайної назви Strong чи Hevy.",
      [
        ["Bench Press (Barbell)", "bench_press_barbell"],
        ["Incline Bench Press (Dumbbell)", "incline_dumbbell_press"],
        ["Chest Fly (Machine)", "pec_deck"],
        ["Lat Pulldown (Cable)", "cable_lat_pulldown"],
        ["Seated Row (Cable)", "cable_seated_row"],
        ["Bent Over Row (Barbell)", "barbell_row"],
        ["Squat (Barbell)", "squat_barbell"],
        ["Romanian Deadlift (Barbell)", "romanian_deadlift"],
        ["Leg Extension (Machine)", "leg_extension"],
        ["Lying Leg Curl (Machine)", "leg_curl"],
        ["Seated Leg Curl (Machine)", "seated_leg_curl"],
        ["Standing Calf Raise (Machine)", "calf_raise_standing"],
        ["Triceps Pushdown (Cable - Straight Bar)", "tricep_pushdown"],
        ["Skullcrusher (Barbell)", "skull_crusher"],
        ["Lateral Raise (Dumbbell)", "lateral_raise"],
        ["Face Pull (Cable)", "cable_face_pull"],
        ["Hip Thrust (Barbell)", "hip_thrust"],
        ["Bicep Curl (Cable)", "cable_curl"],
        ["Pull Up", "pullup|chinup|neutral_pullup"],
        ["Hammer Curl (Dumbbell)", "hammer_curl"],
        ["OHP", "overhead_press_barbell"],
        ["RDL", "romanian_deadlift"],
        ["Reverse Fly (Machine)", "rear_delt_machine"],
        ["Hanging Leg Raise", "hanging_leg_raise"],
      ],
    ),
    exerciseCase(
      "англійські назви: інше обладнання",
      "НЕПРАВИЛЬНО: та сама вправа зі штангою чи блоком замість тренажера або Сміта.",
      [
        ["Shrug (Smith Machine)", "smith_shrug"],
        ["Shrug (Barbell)", "shrugs"],
        ["Incline Bench Press (Smith Machine)", "smith_incline_press"],
        ["Lateral Raise (Machine)", "machine_lateral_raise"],
        ["Bicep Curl (Machine)", "machine_bicep_curl"],
        ["Lat Pulldown - Underhand (Cable)", "reverse_grip_lat_pulldown"],
        ["Pull Up (Assisted)", "assisted_pullup_machine"],
        ["Chest Dip (Assisted)", "assisted_dip_machine"],
        ["Hip Thrust (Smith Machine)", "smith_hip_thrust"],
        ["Single Leg Press", "single_leg_press"],
        ["Crunch (Machine)", "machine_crunch"],
        ["Push Press", "push_press"],
        ["Power Clean", "power_clean"],
        ["Seated Row - Single Arm (Cable)", "cable_row_single_arm"],
        ["Hanging Knee Raise", "hanging_knee_raise"],
        ["Romanian Deadlift (Smith Machine)", "smith_romanian_deadlift"],
      ],
    ),
    exerciseCase(
      "російські назви: поширені",
      "НЕПРАВИЛЬНО: інша вправа або null для звичайної назви GymUp.",
      [
        ["Жим штанги лежа средним хватом", "bench_press_barbell"],
        ["Жим ногами", "leg_press"],
        ["Тяга верхнего блока к груди", "cable_lat_pulldown"],
        ["Разгибание ног в тренажере", "leg_extension"],
        ["Разгибание рук на блоке", "tricep_pushdown"],
        ["Сгибание рук со штангой", "bicep_curl_barbell"],
        ["Становая тяга", "deadlift"],
        ["Тяга штанги в наклоне", "barbell_row"],
        ["Махи гантелями в стороны", "lateral_raise"],
        ["Подъем на носки стоя", "calf_raise_standing"],
        ["Сгибание ног лежа", "leg_curl"],
        ["Гиперэкстензия", "hyperextension"],
      ],
    ),
    exerciseCase(
      "російські назви: інше обладнання",
      "НЕПРАВИЛЬНО: шраги зі штангою замість шрагів у Сміті тощо.",
      [
        ["Шраги в машине Смита", "smith_shrug"],
        ["Жим в Смите на наклонной скамье", "smith_incline_press"],
        ["Тяга верхнего блока обратным хватом", "reverse_grip_lat_pulldown"],
        ["Подтягивания в гравитроне", "assisted_pullup_machine"],
        ["Махи в стороны в тренажере", "machine_lateral_raise"],
        ["Скручивания в тренажере", "machine_crunch"],
        ["Жим одной ногой", "single_leg_press"],
        ["Подъем коленей в висе", "hanging_knee_raise"],
      ],
    ),
  ],
  candidates: prodRoutedCandidates(
    env.LLM_ATTACHMENTS_PROVIDER === "openrouter" ? "openrouter" : "anthropic",
    env.OPENROUTER_ATTACHMENTS_MODEL,
    ATTACHMENTS_ANTHROPIC_MODEL,
  ),
};
