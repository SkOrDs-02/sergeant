/**
 * Програми середнього рівня, додані 2026-12-15 (спека
 * `docs/work/specs/fizruk-catalogs-and-stress.md`). Збирає їх
 * `PROGRAM_CATALOGUE` у `catalogue.ts`; id і порядок `schedule` заморожені
 * знімком `catalogue.slots.snapshot.json`, як і в наявних програм.
 */

import type { TrainingProgramDef } from "./types.js";

export const INTERMEDIATE_PROGRAMS: readonly TrainingProgramDef[] = [
  {
    id: "calisthenics",
    name: "Турнік і бруси",
    description:
      "Чотири дні на тиждень з власною вагою: верх на турніку й брусах, низ на одній нозі й у стрибках. Для тих, хто вже підтягується й віджимається на брусах кілька разів поспіль.",
    days: 4,
    durationWeeks: 8,
    level: "intermediate",
    equipment: "bodyweight",
    schedule: [
      {
        day: 1,
        sessionKey: "cal_upper_a",
        name: "Верх A: підтягування й бруси",
      },
      {
        day: 2,
        sessionKey: "cal_lower_a",
        name: "Низ A: зашагування й козацький присід",
      },
      {
        day: 4,
        sessionKey: "cal_upper_b",
        name: "Верх B: щука з підвищення й віджимання",
      },
      {
        day: 5,
        sessionKey: "cal_lower_b",
        name: "Низ B: випади й стрибки",
      },
    ],
    sessions: {
      cal_upper_a: {
        name: "Верх A",
        exerciseIds: [
          "pullup",
          "dips_chest",
          "inverted_row",
          "pike_pushup",
          "bodyweight_biceps_curl",
          "hanging_leg_raise",
        ],
        progressionKg: 0,
        defaultRestSec: 90,
      },
      cal_lower_a: {
        name: "Низ A",
        exerciseIds: [
          "step_up",
          "hamstring_walkout",
          "cossack_squat",
          "single_leg_calf_raise",
          "l_sit",
        ],
        progressionKg: 0,
        defaultRestSec: 75,
      },
      cal_upper_b: {
        name: "Верх B",
        exerciseIds: [
          "chinup",
          "elevated_pike_pushup",
          "dips_tricep",
          "decline_pushup",
          "scapular_pullup",
          "hanging_oblique_knee_raise",
        ],
        progressionKg: 0,
        defaultRestSec: 90,
      },
      cal_lower_b: {
        name: "Низ B",
        exerciseIds: [
          "split_squat",
          "jump_squat",
          "sliding_leg_curl",
          "reverse_nordic_curl",
          "soleus_raise",
          "hollow_hold",
        ],
        progressionKg: 0,
        defaultRestSec: 75,
      },
    },
  },
  {
    id: "upper_lower_dumbbell",
    name: "Верх і низ із гантелями",
    description:
      "4-денна програма з гантелями й лавою: два тренування верху і два низу, кожна група працює двічі на тиждень. Для тих, хто вже тренується і має вдома набір гантелей.",
    days: 4,
    durationWeeks: 8,
    level: "intermediate",
    equipment: "dumbbells",
    schedule: [
      {
        day: 1,
        sessionKey: "uld_upper_a",
        name: "Верх A: груди, спина, плечі",
      },
      {
        day: 2,
        sessionKey: "uld_lower_a",
        name: "Низ A: болгарські випади й тяга",
      },
      {
        day: 4,
        sessionKey: "uld_upper_b",
        name: "Верх B: похилий жим і руки",
      },
      {
        day: 5,
        sessionKey: "uld_lower_b",
        name: "Низ B: одна нога й сідниці",
      },
    ],
    sessions: {
      uld_upper_a: {
        name: "Верх A",
        exerciseIds: [
          "bench_press_dumbbell",
          "dumbbell_row",
          "overhead_press_dumbbell",
          "lateral_raise",
          "bicep_curl_dumbbell",
          "skull_crusher",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      uld_lower_a: {
        name: "Низ A",
        exerciseIds: [
          "bulgarian_split_squat",
          "romanian_deadlift",
          "step_up",
          "dumbbell_leg_curl_lying",
          "dumbbell_calf_raise",
        ],
        progressionKg: 2.5,
        defaultRestSec: 120,
      },
      uld_upper_b: {
        name: "Верх B",
        exerciseIds: [
          "incline_dumbbell_press",
          "chest_supported_row",
          "arnold_press",
          "reverse_flyes",
          "hammer_curl",
          "tate_press",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      uld_lower_b: {
        name: "Низ B",
        exerciseIds: [
          "squat_goblet",
          "single_leg_deadlift",
          "lateral_lunge_dumbbell",
          "single_leg_hip_thrust",
          "side_lying_hip_abduction_weighted",
          "single_leg_calf_raise",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
    },
  },
  {
    id: "shoulders_arms",
    name: "Плечі й руки",
    description:
      "4-денний блок з акцентом на дельти, біцепс і трицепс: двічі плечі з трицепсом, двічі спина з біцепсом. Ніг у програмі немає, тож це блок на кілька тижнів для тих, хто вже тренується.",
    days: 4,
    durationWeeks: 8,
    level: "intermediate",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "sa_push_a",
        name: "Плечі й трицепс A",
      },
      {
        day: 2,
        sessionKey: "sa_pull_a",
        name: "Спина й біцепс A",
      },
      {
        day: 4,
        sessionKey: "sa_push_b",
        name: "Плечі й трицепс B",
      },
      {
        day: 5,
        sessionKey: "sa_pull_b",
        name: "Спина й біцепс B",
      },
    ],
    sessions: {
      sa_push_a: {
        name: "Плечі й трицепс A",
        exerciseIds: [
          "overhead_press_barbell",
          "close_grip_bench_press",
          "lateral_raise",
          "cable_rear_delt_fly",
          "skull_crusher",
          "rope_pushdown",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      sa_pull_a: {
        name: "Спина й біцепс A",
        exerciseIds: [
          "pullup",
          "barbell_row",
          "bicep_curl_barbell",
          "incline_dumbbell_curl",
          "hammer_curl",
          "wrist_curl",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      sa_push_b: {
        name: "Плечі й трицепс B",
        exerciseIds: [
          "seated_dumbbell_press",
          "cable_lateral_raise",
          "cable_face_pull",
          "jm_press",
          "overhead_tricep_extension",
          "single_arm_pushdown",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      sa_pull_b: {
        name: "Спина й біцепс B",
        exerciseIds: [
          "cable_lat_pulldown",
          "chest_supported_row",
          "preacher_curl",
          "drag_curl",
          "cable_high_curl",
          "zottman_curl",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
    },
  },
  {
    id: "big_three",
    name: "Жим, присід, станова",
    description:
      "Чотири дні на тиждень навколо трьох базових рухів: присід, жим лежачи двічі, станова тяга, кожен з допоміжними вправами. Для тих, хто вже знає техніку штанги і хоче піднімати більше.",
    days: 4,
    durationWeeks: 8,
    level: "intermediate",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "b3_squat",
        name: "Присід: ноги й прес",
      },
      {
        day: 2,
        sessionKey: "b3_bench",
        name: "Жим лежачи: груди й спина",
      },
      {
        day: 4,
        sessionKey: "b3_deadlift",
        name: "Станова тяга і присід на ящик",
      },
      {
        day: 5,
        sessionKey: "b3_bench_b",
        name: "Жим B: з підлоги й над головою",
      },
    ],
    sessions: {
      b3_squat: {
        name: "Присід",
        exerciseIds: [
          "squat_barbell",
          "front_squat",
          "bulgarian_split_squat",
          "leg_curl",
          "calf_raise_standing",
          "ab_wheel_rollout",
        ],
        progressionKg: 5,
        defaultRestSec: 180,
      },
      b3_bench: {
        name: "Жим лежачи",
        exerciseIds: [
          "bench_press_barbell",
          "barbell_row",
          "incline_dumbbell_press",
          "pullup",
          "tricep_pushdown",
          "lateral_raise",
        ],
        progressionKg: 2.5,
        defaultRestSec: 120,
      },
      b3_deadlift: {
        name: "Станова тяга",
        exerciseIds: [
          "deadlift",
          "box_squat",
          "glute_ham_raise",
          "hip_thrust",
          "hanging_leg_raise",
        ],
        progressionKg: 5,
        defaultRestSec: 180,
      },
      b3_bench_b: {
        name: "Жим B",
        exerciseIds: [
          "floor_press_barbell",
          "overhead_press_barbell",
          "pendlay_row",
          "chinup",
          "dips_tricep",
          "cable_face_pull",
        ],
        progressionKg: 2.5,
        defaultRestSec: 120,
      },
    },
  },
  {
    id: "chest_back_split",
    name: "Груди й спина, плечі й руки, ноги",
    description:
      "6-денний спліт: груди зі спиною, плечі з руками і ноги, кожна пара двічі на тиждень у двох варіантах. Для тих, хто вже тренується регулярно і має шість вечорів на тиждень.",
    days: 6,
    durationWeeks: 8,
    level: "intermediate",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "cbs_chest_back_a",
        name: "Груди й спина A",
      },
      {
        day: 2,
        sessionKey: "cbs_arms_a",
        name: "Плечі й руки A",
      },
      {
        day: 3,
        sessionKey: "cbs_legs_a",
        name: "Ноги A",
      },
      {
        day: 4,
        sessionKey: "cbs_chest_back_b",
        name: "Груди й спина B",
      },
      {
        day: 5,
        sessionKey: "cbs_arms_b",
        name: "Плечі й руки B",
      },
      {
        day: 6,
        sessionKey: "cbs_legs_b",
        name: "Ноги B",
      },
    ],
    sessions: {
      cbs_chest_back_a: {
        name: "Груди й спина A",
        exerciseIds: [
          "bench_press_barbell",
          "barbell_row",
          "incline_dumbbell_press",
          "cable_lat_pulldown",
          "cable_crossover",
          "straight_arm_pulldown",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      cbs_arms_a: {
        name: "Плечі й руки A",
        exerciseIds: [
          "overhead_press_barbell",
          "lateral_raise",
          "rear_delt_machine",
          "bicep_curl_barbell",
          "skull_crusher",
          "hammer_curl",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      cbs_legs_a: {
        name: "Ноги A",
        exerciseIds: [
          "squat_barbell",
          "romanian_deadlift",
          "leg_press",
          "leg_curl",
          "leg_extension",
          "calf_raise_standing",
        ],
        progressionKg: 5,
        defaultRestSec: 120,
      },
      cbs_chest_back_b: {
        name: "Груди й спина B",
        exerciseIds: [
          "incline_bench_press",
          "pullup",
          "decline_dumbbell_press",
          "seal_row",
          "cable_crossover_low_to_high",
          "dumbbell_pullover",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      cbs_arms_b: {
        name: "Плечі й руки B",
        exerciseIds: [
          "arnold_press",
          "dips_tricep",
          "cable_lateral_raise",
          "cable_face_pull",
          "ez_bar_curl",
          "rope_pushdown",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      cbs_legs_b: {
        name: "Ноги B",
        exerciseIds: [
          "front_squat",
          "hip_thrust",
          "hack_squat",
          "seated_leg_curl",
          "adductor_machine",
          "calf_raise_seated",
        ],
        progressionKg: 5,
        defaultRestSec: 120,
      },
    },
  },
];
