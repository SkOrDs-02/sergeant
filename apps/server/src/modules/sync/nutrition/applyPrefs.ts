import type { PoolClient } from "pg";
import { NUTRITION_PREFS_MERGE_FIELD } from "@sergeant/shared";

import type { SyncV2Op } from "../../../http/schemas.js";
import { toJsonbParam } from "../syncV2-core.js";
import type { AppliedStatus } from "../syncV2-types.js";

/**
 * Розібрати `prefs_json` патча в plain-обʼєкт. `null`, якщо це не JSON-обʼєкт
 * (масив, скаляр, нерозбірний рядок): злити такий патч нема з чим.
 */
function parsePrefsPatch(raw: unknown): Record<string, unknown> | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

/** Журнал і pull бачать повний знімок без merge-прапорця (див. AI-DANGER). */
function rewriteRowAsFullSnapshot(
  row: Record<string, unknown>,
  fullPrefsJson: string,
): void {
  row["prefs_json"] = fullPrefsJson;
  delete row[NUTRITION_PREFS_MERGE_FIELD];
}

/**
 * Зарезервований ключ карти міток для колонки `active_pantry_id` (вона лежить
 * поза `prefs_json`, але правиться тим самим патчем).
 */
export const ACTIVE_PANTRY_TS_KEY = "@active_pantry_id";

/** Без прототипу: ключі `constructor` / `__proto__` / `toString` не колізять із `Object.prototype`. */
type KeyTsMap = Record<string, number>;

function newKeyTsMap(): KeyTsMap {
  return Object.create(null) as KeyTsMap;
}

interface LockedPrefsRow {
  prefs_json: unknown;
  prefs_key_ts: unknown;
  /** `prefs_key_ts_at = updated_at` (порівняння в SQL, без втрати мікросекунд). */
  key_ts_valid: boolean | null;
  active_pantry_id: string | null;
  updated_at: Date;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Карта міток ключів рядка. Карта з БД дійсна лише коли `prefs_key_ts_at =
 * updated_at` (`key_ts_valid`). Інакше (рядок до міграції 181, запис старим
 * кодом, відкат коду) МАТЕРІАЛІЗУЄМО: кожному ключу `prefs_json` і
 * `@active_pantry_id` мітка = `updated_at` рядка. Ключа, якого немає ні в карті,
 * ні в `prefs_json`, немає й тут (трактується як -∞).
 */
function materializeKeyTs(row: LockedPrefsRow): KeyTsMap {
  if (row.key_ts_valid === true && isPlainObject(row.prefs_key_ts)) {
    const out = newKeyTsMap();
    for (const [k, v] of Object.entries(row.prefs_key_ts)) {
      const n = Number(v);
      if (Number.isFinite(n)) out[k] = n;
    }
    return out;
  }
  const ms = row.updated_at.getTime();
  const out = newKeyTsMap();
  if (isPlainObject(row.prefs_json)) {
    for (const k of Object.keys(row.prefs_json)) out[k] = ms;
  }
  out[ACTIVE_PANTRY_TS_KEY] = ms;
  return out;
}

/** Усі ключі blob-а + pantry з однією міткою (вставка / повна заміна). */
function stampAll(
  keys: Iterable<string>,
  ms: number,
  into: KeyTsMap,
): KeyTsMap {
  for (const k of keys) into[k] = ms;
  into[ACTIVE_PANTRY_TS_KEY] = ms;
  return into;
}

/**
 * `nutrition_prefs` — singleton-рядок користувача.
 *
 * Дві семантики запису `prefs_json`:
 *  - без `prefs_merge` (mobile, старі клієнти): повна заміна, LWW по РЯДКУ
 *    (`updated_at >= clientTs` → `lww_conflict`), як і раніше;
 *  - із `prefs_merge: true` (data-04): `prefs_json` це патч верхніх ключів,
 *    LWW по КЛЮЧАХ: ключ приймається, лише якщо мітка оп-а строго більша за
 *    мітку ключа в `prefs_key_ts` (міграція 181). Відхилені ключі просто не
 *    пишуться; `lww_conflict` лише коли програли ВСІ ключі (і pantry). Контракт —
 *    `@sergeant/shared` (`nutritionPrefsSync.ts`).
 *
 * Рядок читається `SELECT … FOR UPDATE`, тож читання карти й запис бачать один
 * знімок. Мітки по ключах і `updated_at` рядка зв'язані інваріантом
 * `updated_at ≥ усі мітки`; `updated_at` у гілці злиття піднімається лише через
 * `GREATEST`, ніколи не опускається (інакше follow-up отримав би мітку нижчу за
 * мітку іншого пристрою, і той його відкинув би).
 *
 * AI-DANGER: для merge-опа `op.row` ПЕРЕПИСУЄТЬСЯ на злитий повний знімок без
 * прапорця. `syncV2.ts` кладе `op.row` у `sync_op_log` ПІСЛЯ apply, а pull
 * реплеїть журнал на інші пристрої як повну заміну prefs. Якби там лежав
 * голий патч, кожен інший пристрій затер би свої prefs патчем.
 *
 * AI-DANGER: гілка ЗЛИТТЯ з наявним рядком і хоча б одним прийнятим ключем
 * повертає ще й `followUp` (`srv:`-оп із повним злитим рядком, origin NULL).
 * Без нього автор патча лишався без чужих ключів: власний оп pull відсікає за
 * `origin_device_id`, а раніший оп іншого пристрою клієнт пропускає як застарілий.
 * `finalizeRow` у `syncV2-followUp.ts` піднімає `updated_at`, але НЕ чіпає
 * `prefs_key_ts` (підняття міток ключів зняло б захист від старіших патчів) і
 * лише підтягує `prefs_key_ts_at`, якщо карта була узгоджена. Вставка і повна
 * заміна follow-up-а не мають: стан рядка там дорівнює тому, що прислав автор.
 *
 * AI-DANGER: повна заміна ставить мітку `clientMs` і ключам, яких немає в новому
 * blob-і, але які були в карті (інакше старіший патч воскресив би видалений ключ).
 */
export async function applyNutritionPrefs(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  if (op.op === "delete") {
    return { status: "rejected", reason: "delete_not_supported" };
  }

  const row = op.row;

  if (row["user_id"] == null) {
    return { status: "rejected", reason: "missing_user_id" };
  }
  if (row["user_id"] !== userId) {
    return { status: "rejected", reason: "user_id_mismatch" };
  }

  let patch: Record<string, unknown> | null = null;
  if (row[NUTRITION_PREFS_MERGE_FIELD] === true) {
    patch = parsePrefsPatch(row["prefs_json"]);
    if (!patch) return { status: "rejected", reason: "invalid_prefs_patch" };
    // Зарезервований ключ мітки pantry не є ключем prefs: інакше він ділить слот
    // карти з колонкою `active_pantry_id` і перевірка pantry програє сама собі.
    delete patch[ACTIVE_PANTRY_TS_KEY];
  }

  const clientMs = clientTs.getTime();
  const existing = await client.query<LockedPrefsRow>(
    `SELECT prefs_json, prefs_key_ts, active_pantry_id, updated_at,
            (prefs_key_ts_at = updated_at) AS key_ts_valid
       FROM nutrition_prefs
      WHERE user_id = $1
        FOR UPDATE`,
    [userId],
  );
  const current = existing.rows[0];
  // FULL-20261126-NUTR-1: патч без серверного рядка створює його (раніше тут
  // було `retry: prefs_patch_without_base`). Клієнт шле патч, щойно має
  // локальний `prev` (навіть дефолтний кеш нового акаунта), і повного знімка
  // не надсилає ніколи, тож «клієнт повторить, коли базовий рядок зʼявиться»
  // не збувалось. Рядка немає = жоден пристрій ще не доніс prefs, зливати
  // нема з чим, тож патч і є перший знімок. Журнал отримує його як повний
  // знімок без прапорця (див. `rewriteRowAsFullSnapshot` нижче).

  let prefsJson = patch
    ? JSON.stringify(patch)
    : (toJsonbParam(row["prefs_json"]) ?? "{}");
  if (!patch) {
    // Повна заміна: той самий зарезервований ключ у blob-і теж відкидаємо.
    const parsed: unknown = JSON.parse(prefsJson);
    if (isPlainObject(parsed) && ACTIVE_PANTRY_TS_KEY in parsed) {
      delete parsed[ACTIVE_PANTRY_TS_KEY];
      prefsJson = JSON.stringify(parsed);
      // Журнал і стрім несуть той самий очищений blob, що й база.
      rewriteRowAsFullSnapshot(row, prefsJson);
    }
  }
  const activePantryId =
    typeof row["active_pantry_id"] === "string"
      ? row["active_pantry_id"]
      : null;

  if (!current) {
    const blob: unknown = patch ?? JSON.parse(prefsJson);
    const keyTs = stampAll(
      isPlainObject(blob) ? Object.keys(blob) : [],
      clientMs,
      newKeyTsMap(),
    );
    await client.query(
      `INSERT INTO nutrition_prefs
         (user_id, prefs_json, active_pantry_id, created_at, updated_at,
          prefs_key_ts, prefs_key_ts_at)
       VALUES ($1, $2::jsonb, $3, $4, $4, $5::jsonb, $4)`,
      [userId, prefsJson, activePantryId, clientTs, JSON.stringify(keyTs)],
    );
    if (patch) rewriteRowAsFullSnapshot(row, prefsJson);
    return { status: "applied" };
  }

  if (!patch) {
    // Повна заміна: LWW по рядку.
    if (current.updated_at.getTime() >= clientMs) {
      return { status: "rejected", reason: "lww_conflict" };
    }
    const blob: unknown = JSON.parse(prefsJson);
    const keys = new Set<string>(isPlainObject(blob) ? Object.keys(blob) : []);
    for (const k of Object.keys(materializeKeyTs(current))) keys.add(k);
    const keyTs = stampAll(keys, clientMs, newKeyTsMap());
    const res = await client.query(
      `UPDATE nutrition_prefs
         SET prefs_json       = $1::jsonb,
             active_pantry_id = $2,
             updated_at       = $3,
             prefs_key_ts     = $5::jsonb,
             prefs_key_ts_at  = $3
       WHERE user_id = $4 AND updated_at < $3`,
      [prefsJson, activePantryId, clientTs, userId, JSON.stringify(keyTs)],
    );
    if (res.rowCount === 0) {
      return { status: "rejected", reason: "lww_conflict" };
    }
    return { status: "applied" };
  }

  // Злиття по ключах. Рядок заблоковано `FOR UPDATE`, тож карта й запис
  // узгоджені. Порівняння строге: рівна мітка → відхилено.
  const keyTs = materializeKeyTs(current);
  const accepted: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(patch)) {
    const prevMs = Object.hasOwn(keyTs, k) ? keyTs[k]! : -Infinity;
    if (clientMs > prevMs) {
      accepted[k] = v;
      keyTs[k] = clientMs;
    }
  }
  const pantryOk =
    "active_pantry_id" in row &&
    clientMs >
      (Object.hasOwn(keyTs, ACTIVE_PANTRY_TS_KEY)
        ? keyTs[ACTIVE_PANTRY_TS_KEY]!
        : -Infinity);
  if (pantryOk) keyTs[ACTIVE_PANTRY_TS_KEY] = clientMs;
  if (Object.keys(accepted).length === 0 && !pantryOk) {
    return { status: "rejected", reason: "lww_conflict" };
  }

  // `updated_at` лише піднімається (GREATEST), права частина SET бачить старі
  // значення. Не-обʼєктний серверний знімок замінюється прийнятими ключами.
  const merged = await client.query<{
    prefs_json: unknown;
    active_pantry_id?: string | null;
  }>(
    `UPDATE nutrition_prefs
        SET prefs_json       = CASE
                                 WHEN jsonb_typeof(prefs_json) = 'object'
                                   THEN prefs_json || $1::jsonb
                                 ELSE $1::jsonb
                               END,
            active_pantry_id = CASE WHEN $5::boolean THEN $2
                                    ELSE active_pantry_id END,
            prefs_key_ts     = $6::jsonb,
            updated_at       = GREATEST(updated_at, $3),
            prefs_key_ts_at  = GREATEST(updated_at, $3)
      WHERE user_id = $4
      RETURNING prefs_json, active_pantry_id`,
    [
      JSON.stringify(accepted),
      activePantryId,
      clientTs,
      userId,
      pantryOk,
      JSON.stringify(keyTs),
    ],
  );
  const mergedRow = merged.rows[0];
  if (!mergedRow) return { status: "rejected", reason: "lww_conflict" };
  const fullPrefsJson = JSON.stringify(mergedRow.prefs_json);
  rewriteRowAsFullSnapshot(row, fullPrefsJson);
  // Рядок журналу несе ФАКТИЧНИЙ стан сервера, а не те, що прислав патч: якщо
  // pantry програв новішій мітці (`pantryOk=false`), у журналі лежав би
  // `active_pantry_id` патча з його старою міткою, і пристрій із нижчою локальною
  // міткою застосував би його. Ключа немає у вхідному рядку — не додаємо: pull
  // клієнта пропускає `undefined`-колонку (`insertCols`), тобто не чіпає локальну.
  if ("active_pantry_id" in row) {
    row["active_pantry_id"] = mergedRow.active_pantry_id ?? null;
  }
  // Follow-up лише для злиття: результат залежить від стану сервера, а автор
  // патча його ніколи не бачить. Див. `syncV2-followUp.ts`.
  return {
    status: "applied",
    followUp: {
      table: "nutrition_prefs",
      pk: { user_id: userId },
      row: {
        user_id: userId,
        prefs_json: fullPrefsJson,
        active_pantry_id: mergedRow.active_pantry_id ?? null,
      },
    },
  };
}
