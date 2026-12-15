import type { PoolClient } from "pg";

/**
 * In-memory модель Postgres для стрес-тестів apply-шляху комори/їжі.
 *
 * Що моделює (і лише це): SQL-гілки, які реально є в `apply*.ts`.
 *  - `SELECT ... FROM t WHERE id = $a AND user_id = $b`;
 *  - `INSERT INTO t (cols) VALUES ($n, ...)`: без `ON CONFLICT` дубль PK дає
 *    `23505`, `DO NOTHING` дає `rowCount 0`, `DO UPDATE ... WHERE t.updated_at
 *    < EXCLUDED.updated_at` перезаписує лише строго новіший рядок;
 *  - `UPDATE t SET c = $n WHERE c = $m AND updated_at < $k AND deleted_at IS NULL`.
 * Предикати WHERE розбираються з ТЕКСТУ запиту і скануються по всій таблиці,
 * тож забутий `user_id = $n` у коді дасть перезапис чужого рядка саме тут.
 *
 * Чого НЕ моделює: CHECK-обмеження, типи колонок (REAL/INTEGER, переповнення),
 * транзакції, блокування й справжні гонки (їх доводять `*.integration.test.ts`).
 * Незнайомий SQL кидає помилку, а не мовчки «проходить».
 */

export type Row = Record<string, unknown>;

const PK: Record<string, string[]> = {
  nutrition_meals: ["user_id", "id"],
  nutrition_pantries: ["user_id", "id"],
  nutrition_pantry_items: ["user_id", "id"],
  nutrition_recipes: ["user_id", "id"],
  nutrition_pantry_events: ["user_id", "id"],
  nutrition_goal_periods: ["user_id", "id"],
  nutrition_plans: ["user_id", "kind"],
  nutrition_water_log: ["user_id", "date_key"],
  nutrition_shopping_list: ["user_id"],
};

const WATER_DELTA_RE = /LEAST\(\$4::int/;

function ms(v: unknown): number {
  return v instanceof Date ? v.getTime() : Number.NEGATIVE_INFINITY;
}

export class FakeDb {
  readonly tables = new Map<string, Map<string, Row>>();
  queryCount = 0;

  private table(name: string): Map<string, Row> {
    if (!PK[name]) throw new Error(`FakeDb: невідома таблиця ${name}`);
    let t = this.tables.get(name);
    if (!t) {
      t = new Map();
      this.tables.set(name, t);
    }
    return t;
  }

  private key(name: string, row: Row): string {
    return JSON.stringify(PK[name]!.map((c) => row[c]));
  }

  /** Копії рядків таблиці, відсортовані за PK: стан для порівняння між прогонами. */
  rows(name: string): Row[] {
    return [...this.table(name).entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, r]) => ({ ...r }));
  }

  client(): PoolClient {
    return this as unknown as PoolClient;
  }

  async query(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: Row[]; rowCount: number }> {
    this.queryCount += 1;
    const p = (token: string): unknown => params[Number(token) - 1];

    const sel = /^\s*SELECT[\s\S]*?\bFROM\s+(\w+)\s+WHERE([\s\S]*)$/i.exec(sql);
    if (sel) {
      const rows = this.match(sel[1]!, sel[2]!, params);
      return { rows: rows.map((r) => ({ ...r })), rowCount: rows.length };
    }

    const ins =
      /^\s*INSERT INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*?)\)\s*(ON CONFLICT[\s\S]*)?$/i.exec(
        sql,
      );
    if (ins) {
      const [, name, cols, vals, conflict] = ins as unknown as [
        string,
        string,
        string,
        string,
        string | undefined,
      ];
      if (name === "nutrition_water_log" && WATER_DELTA_RE.test(sql)) {
        return this.waterDelta(params);
      }
      const names = cols.split(",").map((c) => c.trim());
      const tokens = vals.split(",").map((v) => /\$(\d+)/.exec(v)![1]!);
      const row: Row = {};
      names.forEach((c, i) => (row[c] = p(tokens[i]!)));
      const t = this.table(name);
      const k = this.key(name, row);
      const prior = t.get(k);
      if (!prior) {
        t.set(k, row);
        return { rows: [], rowCount: 1 };
      }
      if (!conflict) {
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
      }
      if (/DO NOTHING/i.test(conflict)) return { rows: [], rowCount: 0 };
      if (/updated_at\s*<\s*EXCLUDED\.updated_at/i.test(conflict)) {
        if (!(ms(prior["updated_at"]) < ms(row["updated_at"]))) {
          return { rows: [], rowCount: 0 };
        }
      }
      for (const m of conflict.matchAll(/(\w+)\s*=\s*EXCLUDED\.(\w+)/g)) {
        prior[m[1]!] = row[m[2]!];
      }
      return { rows: [], rowCount: 1 };
    }

    const upd = /^\s*UPDATE\s+(\w+)\s+SET([\s\S]*?)\bWHERE([\s\S]*)$/i.exec(
      sql,
    );
    if (upd) {
      const [, name, set, where] = upd as unknown as [
        string,
        string,
        string,
        string,
      ];
      const hit = this.match(name, where, params);
      for (const r of hit) {
        for (const m of set.matchAll(/(\w+)\s*=\s*\$(\d+)/g)) {
          r[m[1]!] = p(m[2]!);
        }
      }
      return { rows: [], rowCount: hit.length };
    }

    throw new Error(`FakeDb: немодельований SQL: ${sql.slice(0, 80)}`);
  }

  /** Рядки, що задовольняють WHERE (рівності, `updated_at < $n`, `deleted_at IS NULL`). */
  private match(name: string, where: string, params: unknown[]): Row[] {
    const eq = [...where.matchAll(/(?<![<>])\b(\w+)\s*=\s*\$(\d+)/g)].map(
      (m) => [m[1]!, params[Number(m[2]) - 1]] as const,
    );
    const lt = /\bupdated_at\s*<\s*\$(\d+)/.exec(where);
    const liveOnly = /deleted_at IS NULL/i.test(where);
    return [...this.table(name).values()].filter(
      (r) =>
        eq.every(([c, v]) => r[c] === v) &&
        (!lt || ms(r["updated_at"]) < ms(params[Number(lt[1]) - 1])) &&
        (!liveOnly || r["deleted_at"] == null),
    );
  }

  /** Дзеркало `applyWaterDelta`: clamp(volume + Δ, 0, max), `updated_at` лише росте. */
  private waterDelta(params: unknown[]): { rows: Row[]; rowCount: number } {
    const [userId, dateKey, delta, max, ts] = params as [
      string,
      string,
      number,
      number,
      Date,
    ];
    const t = this.table("nutrition_water_log");
    const k = JSON.stringify([userId, dateKey]);
    const prior = t.get(k);
    const clamp = (n: number) => Math.max(0, Math.min(max, n));
    const next: Row = prior
      ? {
          ...prior,
          volume_ml: clamp(Number(prior["volume_ml"]) + delta),
          updated_at: new Date(Math.max(ms(prior["updated_at"]), ms(ts))),
        }
      : {
          user_id: userId,
          date_key: dateKey,
          volume_ml: clamp(delta),
          updated_at: ts,
        };
    t.set(k, next);
    return { rows: [{ volume_ml: next["volume_ml"] }], rowCount: 1 };
  }
}
