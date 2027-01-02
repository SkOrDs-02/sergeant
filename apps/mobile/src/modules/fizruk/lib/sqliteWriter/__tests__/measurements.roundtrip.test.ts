// Status: Active.
import Database from "better-sqlite3";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import { useMeasurements } from "../../../hooks/useMeasurements";
import { migrateFizruk } from "../../clientMigrate";
import { extractMeasurementSnapshots } from "../../fizrukDualWriteState";
import {
  clearFizrukSqliteCache,
  refreshFizrukSqliteState,
} from "../../sqliteReader";
import {
  __clearFizrukDualWriteContextForTests,
  registerFizrukDualWriteContext,
} from "../index";
import { upsertMeasurement } from "../measurements";

const USER = "test-user";
const AT = "2026-12-26T08:00:00.000Z";
const modern = {
  id: "modern",
  at: AT,
  weightKg: 81.4,
  bodyFatPct: 18.5,
  neckCm: 38.4,
  bicepLCm: 31.2,
  bicepRCm: 33.1,
  forearmLCm: 26.2,
  forearmRCm: 26.8,
  thighLCm: 55.3,
  thighRCm: 56.4,
  calfLCm: 37.5,
  calfRCm: 38.1,
};

describe("mobile Fizruk measurement backup parity", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = {
      exec: (sql) => {
        db.exec(sql);
      },
      run: (sql, params) => {
        db.prepare(sql).run(...(params ?? []));
      },
      all<R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ): R[] {
        return db.prepare(sql).all(...(params ?? [])) as R[];
      },
    };
    await migrateFizruk(client);
    await migrateRoutine(client);
  });

  afterEach(() => {
    __clearFizrukDualWriteContextForTests();
    clearFizrukSqliteCache();
    db.close();
  });

  it("round-trips modern Web measurement fields through the Mobile writer, cache, and outbox", async () => {
    const snapshot = extractMeasurementSnapshots([modern])[0]!;
    await upsertMeasurement(client, snapshot, { userId: USER, clientTs: AT });

    const cache = await refreshFizrukSqliteState(client, USER);
    expect(cache.measurements).toEqual([{ ...modern, bicepCm: 31.2 }]);

    const op = db
      .prepare(
        "SELECT row FROM sync_op_outbox WHERE table_name = 'fizruk_measurements'",
      )
      .get() as { row: string };
    expect(JSON.parse(op.row)).toMatchObject({
      id: modern.id,
      measured_at: modern.at,
      weight_kg: 81.4,
      bicep_cm: 31.2,
      body_fat_pct: 18.5,
      neck_cm: 38.4,
      bicep_l_cm: 31.2,
      bicep_r_cm: 33.1,
      forearm_l_cm: 26.2,
      forearm_r_cm: 26.8,
      thigh_l_cm: 55.3,
      thigh_r_cm: 56.4,
      calf_l_cm: 37.5,
      calf_r_cm: 38.1,
    });
  });

  it("keeps measured sides distinct from the legacy single value", async () => {
    const insert = db.prepare(
      `INSERT INTO fizruk_measurements
        (id, user_id, measured_at, bicep_cm, bicep_l_cm, bicep_r_cm, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run("mixed", USER, AT, 31.5, null, 33.2, AT);
    insert.run("legacy", USER, AT, 35.5, null, null, AT);

    const cache = await refreshFizrukSqliteState(client, USER);
    expect(cache.measurements.find(({ id }) => id === "mixed")).toMatchObject({
      bicepCm: 31.5,
      bicepRCm: 33.2,
    });
    expect(cache.measurements.find(({ id }) => id === "legacy")).toMatchObject({
      bicepCm: 35.5,
    });
  });

  it("editing visible fields keeps modern values on the edited and untouched rows", async () => {
    const first = { ...modern, waistCm: 82 };
    const second = { ...modern, id: "second", weightKg: 80 };
    for (const snapshot of extractMeasurementSnapshots([first, second])) {
      await upsertMeasurement(client, snapshot, { userId: USER, clientTs: AT });
    }
    await refreshFizrukSqliteState(client, USER);
    const editTs = "2026-12-26T09:00:00.000Z";
    registerFizrukDualWriteContext({
      getUserId: () => USER,
      getMigrationClient: async () => client,
      getNow: () => editTs,
      logger: () => {},
    });
    const { result } = renderHook(() => useMeasurements());

    act(() => {
      result.current.update(modern.id, {
        at: AT,
        values: { weightKg: "82", bicepCm: "32" },
      });
    });

    const loadRow = db.prepare(
      "SELECT * FROM fizruk_measurements WHERE id = ?",
    );
    await waitFor(() => {
      expect(loadRow.get(modern.id)).toMatchObject({
        updated_at: editTs,
        weight_kg: 82,
        waist_cm: null,
        bicep_cm: 32,
        bicep_l_cm: 31.2,
        bicep_r_cm: 33.1,
        body_fat_pct: 18.5,
      });
      expect(loadRow.get(second.id)).toMatchObject({
        updated_at: editTs,
        weight_kg: 80,
        bicep_l_cm: 31.2,
        bicep_r_cm: 33.1,
        calf_r_cm: 38.1,
      });
    });
  });
});
