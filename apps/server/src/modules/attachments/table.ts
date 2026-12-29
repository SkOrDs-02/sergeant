/**
 * Status: Active
 *
 * POST /api/chat/attachments/table: CSV чи XLSX із чату → шапка, рядки й
 * мапа колонок (крок 5c спеки `docs/work/specs/hubchat-attachments.md`).
 * Експорт Strong впізнається за шапкою без моделі й без квоти; іншу
 * таблицю мапить модель за шапкою й першими 10 рядками, і це списує одне
 * розпізнавання з тижневого відра вкладень. Файл ніде не зберігається.
 *
 * Hard Rule #21: ні base64, ні клітинки не логуються, лише розміри.
 *
 * AI-DANGER: клітинки зразка йдуть до моделі ТЕКСТОМ, тож маскуються тут
 * (`maskMachineText`, клас А і клас Б), на відміну від фото й PDF у
 * `recognize.ts`, де маскувати нічим. Сюди потрапляє будь-яка таблиця з
 * чату, зокрема банківська виписка: модель мусить відповісти «не журнал»,
 * не побачивши IBAN, карток і телефонів. Клієнту рядки повертаються як є.
 */
import type { Request, Response } from "express";
import {
  ATTACHMENT_TABLE_SAMPLE_ROWS,
  AttachmentTableRequestSchema,
  AttachmentTableResponseSchema,
  type AttachmentTableMapping,
} from "@sergeant/shared";
import { parseBody } from "../../http/validate.js";
import { extractJsonFromText } from "../../http/jsonSafe.js";
import { abortOnClientClose } from "../../http/clientAbort.js";
import {
  AppError,
  ExternalServiceError,
  UnauthorizedError,
} from "../../obs/errors.js";
import { logger } from "../../obs/logger.js";
import { env } from "../../env.js";
import { getCounterpartyNames } from "../../lib/counterpartyNames.js";
import { maskMachineText } from "../../lib/llmRedaction.js";
import {
  isNonEmptyObject,
  makeAiBadOutputError,
} from "../nutrition/aiOutput.js";
import { WEEKLY_METERS } from "../chat/aiQuotaWeekly.js";
import {
  chargeAttachmentsQuota,
  precheckAttachmentsQuota,
  refundAttachmentsPrecheck,
} from "./quota.js";
import { readTableGrid, strongMapping } from "./tableGrid.js";
import {
  TABLE_MAPPING_STUB,
  TABLE_MAPPING_SYSTEM_PROMPT,
  buildTableMappingPrompt,
  normalizeTableMapping,
} from "./tableMapping.js";
import {
  attachmentsViaOpenRouter,
  callAttachmentsText,
} from "./visionClient.js";

type WithSessionUser = Request & { user?: { id: string } };

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function notWorkouts(): AppError {
  return new AppError("Не схоже на журнал тренувань.", {
    status: 422,
    code: "TABLE_NOT_WORKOUTS",
  });
}

/**
 * Маска лягає на кожну клітинку ДО серіалізації. Після `JSON.stringify`
 * табуляція всередині клітинки стає двома знаками `\t`, і шаблони класу А
 * (роздільник між групами цифр) телефон чи IBAN з такими табами вже не
 * впізнавали.
 */
async function buildMaskedTableMappingPrompt(
  userId: string,
  header: readonly string[],
  rows: readonly string[][],
): Promise<string> {
  const names = await getCounterpartyNames(userId);
  const maskCell = (value: string): string => maskMachineText(value, names);
  return buildTableMappingPrompt(
    header.map(maskCell),
    rows.slice(0, ATTACHMENT_TABLE_SAMPLE_ROWS).map((row) => row.map(maskCell)),
  );
}

async function mapWithModel(
  userId: string,
  header: string[],
  rows: string[][],
  res: Response,
): Promise<{ mapping: AttachmentTableMapping; model: string }> {
  if (
    env.LLM_ATTACHMENTS_PROVIDER !== "stub" &&
    !attachmentsViaOpenRouter() &&
    !env.ANTHROPIC_API_KEY
  ) {
    throw new ExternalServiceError(
      "Розпізнавання вкладень тимчасово недоступне. Спробуй пізніше.",
      { status: 503, code: "ATTACHMENTS_VISION_UNAVAILABLE" },
    );
  }
  const pre = await precheckAttachmentsQuota(userId, "attachments");
  if (!pre.ok) {
    throw new AppError(pre.body.error, {
      status: pre.status,
      code: pre.body.code,
    });
  }
  let text: string;
  let model: string;
  try {
    ({ text, model } = await callAttachmentsText({
      endpoint: "chat-attachments-table",
      maxTokens: 1000,
      system: TABLE_MAPPING_SYSTEM_PROMPT,
      prompt: await buildMaskedTableMappingPrompt(userId, header, rows),
      stubText: TABLE_MAPPING_STUB,
      userId,
      signal: abortOnClientClose(res),
    }));
  } catch (err) {
    await refundAttachmentsPrecheck(pre.plan);
    throw err;
  }
  const parsed = extractJsonFromText(text);
  if (!isNonEmptyObject(parsed)) {
    await refundAttachmentsPrecheck(pre.plan);
    throw makeAiBadOutputError(res, "chat-attachments-table");
  }
  const mapping = normalizeTableMapping(parsed, header.length);
  if (!mapping) {
    // Модель відповіла по суті («це не журнал»): виклик зараховано.
    await chargeAttachmentsQuota(pre.plan, new Set(["attachments"]));
    throw notWorkouts();
  }
  const denied = await chargeAttachmentsQuota(
    pre.plan,
    new Set(["attachments"]),
  );
  if (denied.size > 0) {
    throw new AppError(WEEKLY_METERS.attachments.error, {
      status: 429,
      code: WEEKLY_METERS.attachments.code,
    });
  }
  return { mapping, model };
}

export default async function attachmentTableHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as WithSessionUser).user?.id;
  if (!userId) throw new UnauthorizedError("Потрібна авторизація");

  const { format, data_base64 } = parseBody(AttachmentTableRequestSchema, req);
  const b64 = data_base64.trim();
  if (!BASE64_RE.test(b64)) {
    throw new AppError("Файл пошкоджений.", {
      status: 415,
      code: "INVALID_BASE64",
    });
  }
  const { header, rows } = readTableGrid(Buffer.from(b64, "base64"));

  const strong = strongMapping(header);
  const { mapping, model } = strong
    ? { mapping: strong, model: null }
    : await mapWithModel(userId, header, rows, res);

  logger.info({
    msg: "attachments_table",
    format,
    source: strong ? "strong" : "mapped",
    model,
    rows: rows.length,
    columns: header.length,
  });

  res.status(200).json(
    AttachmentTableResponseSchema.parse({
      source: strong ? "strong" : "mapped",
      header,
      rows,
      mapping,
    }),
  );
}
