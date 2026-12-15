import type { Request, Response } from "express";
import { PhotoFeedbackSchema } from "@sergeant/shared";
import { parseBody } from "../../http/validate.js";
import { UnauthorizedError } from "../../obs/errors.js";
import { recordCorrection } from "./photoTrainingSamples.js";

type AuthedRequest = Request & { user?: { id: string } };

/**
 * POST /api/nutrition/photo-feedback - версія людини для кадру, який
 * analyze-photo уже поклав у датасет (спека
 * `nutrition-photo-training-dataset.md`). Квоту не списує і модель не кличе.
 *
 * `stored: false` - звичайна відповідь, а не помилка: людина вимкнула збір,
 * кадр протух чи пару вже закрито. Клієнт шле цей запит у фоні й на
 * відповідь не дивиться.
 */
export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) throw new UnauthorizedError("Потрібна автентифікація");
  const body = parseBody(PhotoFeedbackSchema, req);
  const stored = await recordCorrection(userId, body);
  res.status(200).json({ stored });
}
