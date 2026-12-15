/**
 * HTTP-шар спільної бази продуктів (спека `nutrition-shared-products.md`).
 *
 *   PUT    /api/nutrition/contributions/:barcode         своя версія (Р2, Р3)
 *   DELETE /api/nutrition/contributions/:barcode         відкликати (Р7)
 *   POST   /api/nutrition/contributions/:barcode/report  «Неправильні дані» (Р5)
 *
 * Сесія обовʼязкова (`requireSession()` на `/api/nutrition`): анонім не
 * ділиться (Р2). Після кожної зміни скидається in-memory кеш сканера для
 * коду, інакше прихована чи нова версія доїхала б лише через TTL кешу.
 */
import type { Request, Response } from "express";
import {
  ProductContributionInputSchema,
  ProductContributionReportedSchema,
  ProductContributionSavedSchema,
  ProductContributionWithdrawnSchema,
} from "@sergeant/shared/schemas";
import { parseBody } from "../../http/validate.js";
import {
  AppError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../obs/errors.js";
import { invalidateBarcodeCache } from "./barcode.js";
import {
  checkContributionQuality,
  reportCurrentVersion,
  saveContribution,
  withdrawContribution,
} from "./productContributions.js";

type AuthedRequest = Request & { user?: { id: string } };

function requireUserId(req: Request): string {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) throw new UnauthorizedError("Потрібна автентифікація");
  return userId;
}

/**
 * Той самий штрихкод, що приймає `product_catalog`: лише цифри, 8..14.
 * Вагові коди магазину (префікс 2) у спільну базу не йдуть: у кожної мережі
 * вони свої.
 */
function parseBarcodeParam(req: Request): string {
  const raw = String(req.params["barcode"] ?? "").replace(/\D/g, "");
  if (!/^\d{8,14}$/.test(raw) || raw.startsWith("2")) {
    throw new ValidationError("Неправильний штрихкод: потрібно 8–14 цифр.");
  }
  return raw;
}

export async function saveContributionHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = requireUserId(req);
  const barcode = parseBarcodeParam(req);
  const input = parseBody(ProductContributionInputSchema, req);
  const verdict = checkContributionQuality(input);
  if (!verdict.ok) {
    throw new AppError(
      verdict.reason === "no_macros"
        ? "Додай хоча б одне значення КБЖВ, щоб поділитися продуктом."
        : "Калорії не сходяться з білками, жирами й вуглеводами. Перевір числа з етикетки.",
      {
        status: 422,
        code:
          verdict.reason === "no_macros"
            ? "CONTRIBUTION_NO_MACROS"
            : "CONTRIBUTION_ATWATER",
      },
    );
  }
  const versionKey = await saveContribution(userId, barcode, input);
  invalidateBarcodeCache(barcode);
  res
    .status(200)
    .json(ProductContributionSavedSchema.parse({ ok: true, versionKey }));
}

export async function withdrawContributionHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = requireUserId(req);
  const barcode = parseBarcodeParam(req);
  await withdrawContribution(userId, barcode);
  invalidateBarcodeCache(barcode);
  res.status(200).json(ProductContributionWithdrawnSchema.parse({ ok: true }));
}

export async function reportContributionHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = requireUserId(req);
  const barcode = parseBarcodeParam(req);
  const result = await reportCurrentVersion(userId, barcode);
  if (!result) {
    throw new NotFoundError(
      "Для цього штрихкоду немає продукту зі спільної бази.",
    );
  }
  if (result.hidden) invalidateBarcodeCache(barcode);
  res.status(200).json(
    ProductContributionReportedSchema.parse({
      ok: true,
      hidden: result.hidden,
    }),
  );
}
