#!/usr/bin/env node
/**
 * Status: Active
 *
 * Експорт датасету фото страв (`ai_photo_training_samples`, міграція 189;
 * спека `docs/work/specs/nutrition-photo-training-dataset.md`).
 *
 * Віддає лише підтверджені пари: кадр, відповідь моделі (і останній refine),
 * версія людини з журналу. `user_id` у вивід НЕ йде: рядок ідентифікує лише
 * `id` зразка. У stderr ідуть тільки лічильники (Hard Rule #21).
 *
 * Два режими:
 *   - без `--out`: JSONL у stdout, кадр вкладено як `image_base64`. Так
 *     зручно з VPS: `docker exec <api> node dist-server/exportPhotoDataset.js
 *     > dataset.jsonl`.
 *   - `--out=<dir>`: `<dir>/samples.jsonl` і `<dir>/images/<id>.<ext>`.
 *
 * Usage:
 *   pnpm --filter @sergeant/server export:photo-dataset -- --out=./photo-dataset
 *   node dist-server/exportPhotoDataset.js --since=2027-01-01 > dataset.jsonl
 *
 * Exit codes: 0 успіх; 1 аргументи; 2 помилка БД чи запису.
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * операторський CLI: шлях виводу задає сам оператор через `--out`, а імена
 * файлів кадрів будуються з числового `id` зразка. */
import { parseArgs } from "node:util";
import process from "node:process";
import fs from "node:fs/promises";
import path from "node:path";

const BATCH_SIZE = 100;

export interface ExportArgs {
  out: string | null;
  since: Date | null;
  help: boolean;
}

export function parseCliArgs(argv: readonly string[]): {
  parsed?: ExportArgs;
  error?: string;
} {
  // `pnpm <script> -- --out=x` передає `--` далі як аргумент.
  const args = argv.filter((a) => a !== "--");
  try {
    const { values } = parseArgs({
      args,
      options: {
        out: { type: "string" },
        since: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
    });
    let since: Date | null = null;
    if (values.since !== undefined) {
      since = new Date(values.since);
      if (Number.isNaN(since.getTime())) {
        return { error: `--since: не дата (${values.since})` };
      }
    }
    return {
      parsed: {
        out: values.out ?? null,
        since,
        help: values.help === true,
      },
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export interface SampleRow {
  id: string | number;
  image: Buffer;
  image_mime: string;
  ai_model: string | null;
  ai_result: unknown;
  refined_result: unknown;
  refine_qna: unknown;
  refine_count: number;
  final_items: unknown;
  created_at: Date;
  corrected_at: Date;
}

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

export function imageExt(mime: string): string {
  return EXT_BY_MIME[mime] ?? "bin";
}

/** Рядок JSONL без кадру. `id` - число (Hard Rule #1: BIGSERIAL іде рядком). */
export function toRecord(row: SampleRow): Record<string, unknown> {
  return {
    id: Number(row.id),
    image_mime: row.image_mime,
    ai_model: row.ai_model,
    ai_result: row.ai_result,
    refined_result: row.refined_result,
    refine_qna: row.refine_qna,
    refine_count: row.refine_count,
    final_items: row.final_items,
    created_at: new Date(row.created_at).toISOString(),
    corrected_at: new Date(row.corrected_at).toISOString(),
  };
}

interface Queryable {
  query<R>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
}

/**
 * Keyset за `id` лише по підтверджених парах ТИХ, хто зараз має обидві згоди:
 * на навчання (`ai_training_consent`) і на дані здоровʼя
 * (`health_data_consent`): фото їжі це дані здоровʼя. Відкликання стирає
 * рядки в `upsertUserPreferences`, а цей фільтр страхує експорт від рядка,
 * що лишився попри збій чи старий код. Немає рядка налаштувань: fail-closed.
 */
export async function* iterateSamples(
  db: Queryable,
  since: Date | null,
): AsyncGenerator<SampleRow> {
  let afterId = 0;
  for (;;) {
    const { rows } = await db.query<SampleRow>(
      `SELECT s.id, s.image, s.image_mime, s.ai_model, s.ai_result,
              s.refined_result, s.refine_qna, s.refine_count, s.final_items,
              s.created_at, s.corrected_at
         FROM ai_photo_training_samples s
         JOIN user_preferences p ON p.user_id = s.user_id
        WHERE s.corrected_at IS NOT NULL AND s.id > $1
          AND p.ai_training_consent = TRUE
          AND p.health_data_consent = TRUE
          AND ($2::timestamptz IS NULL OR s.corrected_at >= $2)
        ORDER BY s.id
        LIMIT $3`,
      [afterId, since, BATCH_SIZE],
    );
    if (rows.length === 0) return;
    for (const row of rows) yield row;
    afterId = Number(rows[rows.length - 1]!.id);
  }
}

export async function runExport(
  db: Queryable,
  args: ExportArgs,
  writeStdout: (line: string) => void,
): Promise<number> {
  let count = 0;
  if (args.out) {
    const imagesDir = path.join(args.out, "images");
    await fs.mkdir(imagesDir, { recursive: true });
    const handle = await fs.open(path.join(args.out, "samples.jsonl"), "w");
    try {
      for await (const row of iterateSamples(db, args.since)) {
        const record = toRecord(row);
        const file = `images/${record["id"]}.${imageExt(row.image_mime)}`;
        await fs.writeFile(path.join(args.out, file), row.image);
        await handle.write(`${JSON.stringify({ ...record, image: file })}\n`);
        count += 1;
      }
    } finally {
      await handle.close();
    }
  } else {
    for await (const row of iterateSamples(db, args.since)) {
      writeStdout(
        `${JSON.stringify({
          ...toRecord(row),
          image_base64: row.image.toString("base64"),
        })}\n`,
      );
      count += 1;
    }
  }
  return count;
}

const HELP = `Експорт датасету фото страв (підтверджені пари) у JSONL.

  --out=<dir>     Писати <dir>/samples.jsonl і <dir>/images/. Без нього JSONL
                  з image_base64 іде в stdout.
  --since=<дата>  Лише пари, підтверджені від цієї дати (ISO).
  --help, -h      Ця довідка.

Env: DATABASE_URL.`;

async function main(argv: readonly string[]): Promise<number> {
  const result = parseCliArgs(argv);
  if (result.error || !result.parsed) {
    process.stderr.write(`export-photo-dataset: ${result.error}\n`);
    return 1;
  }
  if (result.parsed.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const { default: pool } = await import("../db.js");
  try {
    const count = await runExport(pool, result.parsed, (line) =>
      process.stdout.write(line),
    );
    process.stderr.write(`export-photo-dataset: samples=${count}\n`);
    return 0;
  } catch (err) {
    process.stderr.write(
      `export-photo-dataset: failed (${err instanceof Error ? err.message : "error"})\n`,
    );
    return 2;
  } finally {
    await pool.end().catch(() => {
      /* best-effort */
    });
  }
}

const isMain =
  process.argv[1]?.endsWith("exportPhotoDataset.ts") ||
  process.argv[1]?.endsWith("exportPhotoDataset.js");

if (isMain) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch(() => process.exit(2));
}
