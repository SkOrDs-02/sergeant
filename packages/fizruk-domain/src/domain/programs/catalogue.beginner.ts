/**
 * Програми для новачків, додані 2026-12-15 (спека
 * `docs/work/specs/fizruk-catalogs-and-stress.md`). Збирає їх
 * `PROGRAM_CATALOGUE` у `catalogue.ts`; id і порядок `schedule` заморожені
 * знімком `catalogue.slots.snapshot.json`, як і в наявних програм.
 */

import type { TrainingProgramDef } from "./types.js";

export const BEGINNER_PROGRAMS: readonly TrainingProgramDef[] = [
  {
    id: "dumbbell_home",
    name: "Гантелі вдома",
    description:
      "Три тренування всього тіла на тиждень з парою гантелей і лавою з регульованим нахилом, без штанги й тренажерів. Для тих, хто тренується вдома і тільки починає.",
    days: 3,
    durationWeeks: 6,
    level: "beginner",
    equipment: "dumbbells",
    schedule: [
      {
        day: 1,
        sessionKey: "dh_a",
        name: "Все тіло A: присід і жим",
      },
      {
        day: 3,
        sessionKey: "dh_b",
        name: "Все тіло B: тяга і плечі",
      },
      {
        day: 5,
        sessionKey: "dh_c",
        name: "Все тіло C: випади й верх грудей",
      },
    ],
    sessions: {
      dh_a: {
        name: "Все тіло A",
        exerciseIds: [
          "squat_goblet",
          "bench_press_dumbbell",
          "dumbbell_row",
          "lateral_raise",
          "bicep_curl_dumbbell",
          "plank",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      dh_b: {
        name: "Все тіло B",
        exerciseIds: [
          "romanian_deadlift",
          "seated_dumbbell_press",
          "chest_supported_row",
          "reverse_lunge",
          "tricep_kickback",
          "dead_bug",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      dh_c: {
        name: "Все тіло C",
        exerciseIds: [
          "split_squat",
          "incline_dumbbell_press",
          "incline_y_raise",
          "single_leg_hip_thrust",
          "hammer_curl",
          "dumbbell_side_bend",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
    },
  },
  {
    id: "glutes_legs",
    name: "Сідниці й ноги",
    description:
      "Три дні на тиждень з акцентом на сідниці, задню поверхню стегна й квадрицепс, з окремою роботою на відвідні й привідні мʼязи. Верху тіла в програмі немає. Для новачків у залі.",
    days: 3,
    durationWeeks: 8,
    level: "beginner",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "gl_a",
        name: "Сідниці: місток і тяга",
      },
      {
        day: 3,
        sessionKey: "gl_b",
        name: "Ноги: присід і жим ногами",
      },
      {
        day: 5,
        sessionKey: "gl_c",
        name: "Сідниці: відведення й стабілізатори",
      },
    ],
    sessions: {
      gl_a: {
        name: "Сідниці A",
        exerciseIds: [
          "hip_thrust",
          "romanian_deadlift",
          "leg_curl",
          "cable_kickback",
          "abductor_machine",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      gl_b: {
        name: "Ноги B",
        exerciseIds: [
          "squat_goblet",
          "leg_press",
          "walking_lunge",
          "leg_extension",
          "cable_hip_abduction",
          "calf_raise_standing",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      gl_c: {
        name: "Сідниці C",
        exerciseIds: [
          "smith_hip_thrust",
          "sumo_squat",
          "step_up",
          "cable_pull_through",
          "machine_glute_kickback",
          "adductor_machine",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
    },
  },
  {
    id: "machines_beginner",
    name: "Новачок на тренажерах",
    description:
      "Два тренування всього тіла на тиждень лише на тренажерах і блоках: траєкторію задає машина, вільної ваги немає. Для перших тижнів у залі.",
    days: 2,
    durationWeeks: 8,
    level: "beginner",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "mb_a",
        name: "Тренажери A: все тіло",
      },
      {
        day: 4,
        sessionKey: "mb_b",
        name: "Тренажери B: все тіло",
      },
    ],
    sessions: {
      mb_a: {
        name: "Тренажери A",
        exerciseIds: [
          "leg_press",
          "machine_chest_press",
          "cable_lat_pulldown",
          "seated_leg_curl",
          "machine_lateral_raise",
          "machine_crunch",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      mb_b: {
        name: "Тренажери B",
        exerciseIds: [
          "hack_squat",
          "cable_seated_row",
          "machine_incline_chest_press",
          "leg_extension",
          "rear_delt_machine",
          "tricep_pushdown",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
    },
  },
  {
    id: "bands_travel",
    name: "Резинки: дім і подорожі",
    description:
      "Три тренування на тиждень з резинкою і власною вагою, без лави й турніка. Знадобиться дверне кріплення для резинки, і весь набір вміщається в рюкзак. Для дому, готелю чи відпустки.",
    days: 3,
    durationWeeks: 6,
    level: "beginner",
    equipment: "bands",
    schedule: [
      {
        day: 1,
        sessionKey: "bt_upper",
        name: "Резинки A: верх",
      },
      {
        day: 3,
        sessionKey: "bt_lower",
        name: "Резинки B: ноги й кор",
      },
      {
        day: 5,
        sessionKey: "bt_full",
        name: "Резинки C: все тіло",
      },
    ],
    sessions: {
      bt_upper: {
        name: "Резинки A",
        exerciseIds: [
          "pushup",
          "band_row",
          "band_overhead_press",
          "band_pull_apart",
          "band_bicep_curl",
          "band_tricep_pushdown",
        ],
        progressionKg: 0,
        defaultRestSec: 60,
      },
      bt_lower: {
        name: "Резинки B",
        exerciseIds: [
          "band_squat",
          "band_good_morning",
          "glute_bridge",
          "lateral_band_walk",
          "band_calf_raise",
          "dead_bug",
        ],
        progressionKg: 0,
        defaultRestSec: 60,
      },
      bt_full: {
        name: "Резинки C",
        exerciseIds: [
          "reverse_lunge",
          "band_chest_press",
          "band_single_arm_row",
          "band_pull_through",
          "band_face_pull",
          "band_woodchop",
        ],
        progressionKg: 0,
        defaultRestSec: 60,
      },
    },
  },
  {
    id: "kettlebell_full_body",
    name: "Гиря: все тіло",
    description:
      "Три тренування всього тіла на тиждень з однією гирею і власною вагою, без махів і ривків. Для тих, хто тренується вдома чи у дворі і тільки починає.",
    days: 3,
    durationWeeks: 6,
    level: "beginner",
    equipment: "kettlebell",
    schedule: [
      {
        day: 1,
        sessionKey: "kb_a",
        name: "Гиря A: присід, жим, тяга",
      },
      {
        day: 3,
        sessionKey: "kb_b",
        name: "Гиря B: станова і жим над головою",
      },
      {
        day: 5,
        sessionKey: "kb_c",
        name: "Гиря C: сумо і тяга збоку",
      },
    ],
    sessions: {
      kb_a: {
        name: "Гиря A",
        exerciseIds: [
          "squat_goblet",
          "kettlebell_floor_press",
          "kettlebell_row_one_arm",
          "kettlebell_glute_bridge",
          "kettlebell_side_bend",
          "plank",
        ],
        progressionKg: 0,
        defaultRestSec: 75,
      },
      kb_b: {
        name: "Гиря B",
        exerciseIds: [
          "kettlebell_deadlift",
          "kettlebell_press_one_arm",
          "pushup",
          "kettlebell_rack_lunge",
          "prone_y_raise",
          "dead_bug",
        ],
        progressionKg: 0,
        defaultRestSec: 75,
      },
      kb_c: {
        name: "Гиря C",
        exerciseIds: [
          "sumo_squat",
          "kettlebell_suitcase_deadlift",
          "kettlebell_row_one_arm",
          "incline_pushup",
          "reverse_lunge",
          "side_plank",
        ],
        progressionKg: 0,
        defaultRestSec: 75,
      },
    },
  },
  {
    id: "bodyweight_minimum",
    name: "Мінімум без обладнання",
    description:
      "Два тренування всього тіла на тиждень на підлозі, без турніка й будь-якого снаряда. Для тижнів, коли немає ні залу, ні часу, а ритм тримати хочеться.",
    days: 2,
    durationWeeks: 6,
    level: "beginner",
    equipment: "bodyweight",
    schedule: [
      {
        day: 1,
        sessionKey: "bwm_a",
        name: "День A: присід і віджимання",
      },
      {
        day: 4,
        sessionKey: "bwm_b",
        name: "День B: випади й плечі",
      },
    ],
    sessions: {
      bwm_a: {
        name: "День A",
        exerciseIds: [
          "squat_bodyweight",
          "pushup",
          "reverse_lunge",
          "glute_bridge",
          "superman",
          "plank",
        ],
        progressionKg: 0,
        defaultRestSec: 60,
      },
      bwm_b: {
        name: "День B",
        exerciseIds: [
          "split_squat",
          "pike_pushup",
          "bodyweight_good_morning",
          "prone_t_raise",
          "marching_glute_bridge",
          "dead_bug",
        ],
        progressionKg: 0,
        defaultRestSec: 60,
      },
    },
  },
  {
    id: "core_short",
    name: "Кор за 20 хвилин",
    description:
      "Три короткі тренування преса й поясниці на тиждень, по пʼять вправ на підлозі. Для тижнів, коли на тренування є лише 20 хвилин.",
    days: 3,
    durationWeeks: 6,
    level: "beginner",
    equipment: "bodyweight",
    schedule: [
      {
        day: 1,
        sessionKey: "core_a",
        name: "Кор A: стабільність",
      },
      {
        day: 3,
        sessionKey: "core_b",
        name: "Кор B: скручування",
      },
      {
        day: 5,
        sessionKey: "core_c",
        name: "Кор C: косі й низ преса",
      },
    ],
    sessions: {
      core_a: {
        name: "Кор A",
        exerciseIds: [
          "plank",
          "dead_bug",
          "bird_dog",
          "side_plank",
          "reverse_crunch",
        ],
        progressionKg: 0,
        defaultRestSec: 45,
      },
      core_b: {
        name: "Кор B",
        exerciseIds: [
          "plank_shoulder_tap",
          "bicycle_crunch",
          "heel_touch",
          "flutter_kicks",
          "superman",
        ],
        progressionKg: 0,
        defaultRestSec: 45,
      },
      core_c: {
        name: "Кор C",
        exerciseIds: [
          "mountain_climber",
          "side_plank_hip_dip",
          "sit_up",
          "leg_raise",
          "russian_twist",
        ],
        progressionKg: 0,
        defaultRestSec: 45,
      },
    },
  },
  {
    id: "back_posture",
    name: "Спина й постава",
    description:
      "Три дні на тиждень на спину, задню дельту й поперек: тяги згори й до пояса, робота лопатками. Грудей, рук і ніг у програмі немає. Для тих, хто багато сидить і хоче тримати плечі розправленими.",
    days: 3,
    durationWeeks: 8,
    level: "beginner",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "bp_a",
        name: "Спина A: широчайші й лопатки",
      },
      {
        day: 3,
        sessionKey: "bp_b",
        name: "Спина B: тяга до пояса й ротатори",
      },
      {
        day: 5,
        sessionKey: "bp_c",
        name: "Спина C: лопатки й поперек",
      },
    ],
    sessions: {
      bp_a: {
        name: "Спина A",
        exerciseIds: [
          "cable_lat_pulldown",
          "chest_supported_row",
          "cable_face_pull",
          "straight_arm_pulldown",
          "prone_incline_shrug",
          "bird_dog",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      bp_b: {
        name: "Спина B",
        exerciseIds: [
          "cable_seated_row",
          "assisted_pullup_machine",
          "hyperextension",
          "rear_delt_machine",
          "cable_external_rotation",
          "dead_bug",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
      bp_c: {
        name: "Спина C",
        exerciseIds: [
          "dumbbell_row",
          "reverse_grip_lat_pulldown",
          "incline_y_raise",
          "band_pull_apart",
          "machine_back_extension",
          "pallof_press",
        ],
        progressionKg: 2.5,
        defaultRestSec: 75,
      },
    },
  },
  {
    id: "ppl_three_day",
    name: "Push Pull Legs, 3 дні",
    description:
      "Push, Pull і Legs по одному разу на тиждень, кожна група працює раз на тиждень з повним обсягом. Для новачків, яким шість днів PPL забагато.",
    days: 3,
    durationWeeks: 8,
    level: "beginner",
    equipment: "gym",
    schedule: [
      {
        day: 1,
        sessionKey: "ppl3_push",
        name: "Push: Груди, плечі, трицепс",
      },
      {
        day: 3,
        sessionKey: "ppl3_pull",
        name: "Pull: Спина, біцепс",
      },
      {
        day: 5,
        sessionKey: "ppl3_legs",
        name: "Legs: Ноги, сідниці",
      },
    ],
    sessions: {
      ppl3_push: {
        name: "Push Day",
        exerciseIds: [
          "bench_press_barbell",
          "seated_dumbbell_press",
          "machine_incline_chest_press",
          "lateral_raise",
          "tricep_pushdown",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      ppl3_pull: {
        name: "Pull Day",
        exerciseIds: [
          "cable_lat_pulldown",
          "cable_seated_row",
          "machine_high_row",
          "cable_face_pull",
          "bicep_curl_dumbbell",
          "hammer_curl",
        ],
        progressionKg: 2.5,
        defaultRestSec: 90,
      },
      ppl3_legs: {
        name: "Leg Day",
        exerciseIds: [
          "squat_goblet",
          "leg_press",
          "romanian_deadlift",
          "leg_curl",
          "leg_extension",
          "calf_raise_standing",
        ],
        progressionKg: 5,
        defaultRestSec: 120,
      },
    },
  },
];
