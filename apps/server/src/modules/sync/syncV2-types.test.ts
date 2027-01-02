import { describe, expect, it } from "vitest";

import {
  APPLY_REJECT_REASONS,
  ENGINE_REJECT_REASONS,
  type AppliedStatus,
  type RejectReason,
  type SyncV2Outcome,
} from "./syncV2-types.js";

describe("syncV2 wire reason/type registries", () => {
  it("keeps apply-level reject reasons unique and label-safe", () => {
    // CodeRabbit PR #627: +1 `invalid_tz_offset_min` (tz_offset_min range
    // validation) — mirrors the count bump in `obs/metrics.test.ts`.
    // Спека fizruk-readiness-check: +1 `invalid_chosen_variant` — значення
    // поза переліком відкидається на рівні sync, а не доходить до CHECK у
    // міграції 134 і не стає 500-кою.
    // Міграція 146: +10 причин на решту полів веб-форми заміру (жир, шия,
    // передпліччя, стегно, литка, ліва/права сторони біцепса).
    // Аудит 2026-10-01 (rel-01): +3 причини розкладу звички
    // (`invalid_recurrence`, `invalid_start_date`, `invalid_end_date`).
    // Аудит 2026-10-01 (data-04): +1 `invalid_prefs_patch` (nutrition_prefs
    // із prefs_merge мусить нести JSON-обʼєкт).
    // Міграція 170 (Рутина): +5 причин лічильника й автовідмітки звички.
    // Міграція 171 (Фізрук): +1 `invalid_program_ref`.
    // Міграція 172 (Фізрук, тип виміру): +1 `invalid_measure`.
    // Міграція 176 (Фізрук, Фз-3 (в)): +2 `invalid_done`, `invalid_set_type`.
    // Finyk 2026-11-29: +1 `client_outdated`.
    // Міграція 192 (Фізрук, нотатка до вправи): +1 `invalid_note`.
    // Міграція 193 (Фізрук, тижні програми): +1 `invalid_program_run`.
    // Міграція 196 (Фізрук, вибір людини): +1 `invalid_setting`.
    expect(APPLY_REJECT_REASONS).toHaveLength(92);
    expect(new Set(APPLY_REJECT_REASONS).size).toBe(
      APPLY_REJECT_REASONS.length,
    );
    expect(APPLY_REJECT_REASONS).toEqual(
      expect.arrayContaining([
        "lww_conflict",
        "tombstoned",
        "missing_user_id",
        "invalid_delta",
        // Append-only ledger комори (W1-PANTRY-APPEND стадія 1).
        "invalid_event_kind",
        "missing_delta_or_abs",
        // Append-only журнал цілей КБЖВ (W1-KBJU-APPEND стадія 1).
        "invalid_goal_origin",
        // Pre-beta input-boundaries audit — unbounded name/label/note/text
        // fields in sync payloads.
        "text_too_long",
      ]),
    );
    for (const reason of APPLY_REJECT_REASONS) {
      expect(reason).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it("keeps engine-level reject reasons unique and label-safe", () => {
    expect(ENGINE_REJECT_REASONS).toEqual([
      "clock_skew",
      "table_not_allowed",
      "apply_failed",
      "duplicate",
      "op_not_supported",
      // Запис у `sync_op_log` живе під savepoint-ом `op_log_write`; його
      // помилка відхиляє один оп, а не валить батч 500-кою.
      "oplog_write_failed",
      // `U+0000` / одинокий сурогат у `row` відсікається ДО apply (data-17).
      "invalid_text_encoding",
      // `increment` старший за вікно чистки журналу (ADR-0105 §2).
      "stale_increment",
    ]);
    expect(new Set(ENGINE_REJECT_REASONS).size).toBe(
      ENGINE_REJECT_REASONS.length,
    );
  });

  it("accepts the exported discriminated status/outcome unions at compile time", () => {
    const rejected: AppliedStatus = {
      status: "rejected",
      reason: "missing_user_id",
    };
    const applied: AppliedStatus = { status: "applied" };
    const reason: RejectReason = "table_not_allowed";
    const outcomes: SyncV2Outcome[] = [
      "ok",
      "empty",
      "partial",
      "conflict",
      "invalid",
      "too_large",
      "unauthorized",
      "error",
    ];

    expect(rejected.reason).toBe("missing_user_id");
    expect(applied.status).toBe("applied");
    expect(reason).toBe("table_not_allowed");
    expect(outcomes).toHaveLength(8);
  });
});
