/** Status: Active. Розрізнення помилок валідації зображень і звичайних відповідей API. */
import { expect, it } from "vitest";
import { isImageValidationErrorBody } from "./imageValidationError";

it.each(["INVALID_BASE64", "TOO_LARGE", "TRUNCATED"])(
  "розпізнає %s із текстом помилки",
  (code) =>
    expect(isImageValidationErrorBody({ code, detail: "Деталі" })).toBe(true),
);

it.each([null, "image/png"])(
  "приймає %j як визначений тип у відповіді MAGIC_MISMATCH",
  (detected_mime) => {
    expect(
      isImageValidationErrorBody({
        code: "MAGIC_MISMATCH",
        detail: "Тип не збігається",
        declared_mime: "image/jpeg",
        detected_mime,
      }),
    ).toBe(true);
  },
);

const invalidBodies = [
  null,
  "Помилка",
  [],
  { code: "TOO_LARGE", message: "Зображення завелике", requestId: "example" },
  { code: "UNKNOWN", detail: "Помилка" },
  { code: "MAGIC_MISMATCH", detail: "Помилка", declared_mime: "image/jpeg" },
  { code: "MAGIC_MISMATCH", detail: "Помилка", detected_mime: null },
];

it.each(invalidBodies.map((body) => ({ body })))(
  "відхиляє неповну або сторонню відповідь $body",
  ({ body }) => {
    expect(isImageValidationErrorBody(body)).toBe(false);
  },
);
