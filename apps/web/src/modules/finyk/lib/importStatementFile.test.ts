import { describe, expect, it, vi } from "vitest";
import {
  IMPORT_STATEMENT_FILE_ACCEPT,
  IMPORT_STATEMENT_MAX_FILE_BYTES,
  readStatementFile,
} from "./importStatementFile";

describe("readStatementFile", () => {
  it("віддає файл сирим base64 разом з іменем", async () => {
    const file = new File(["Дата;Сума\n16.08.2026;-12,50\n"], "vypyska.csv", {
      type: "text/csv",
    });
    const result = await readStatementFile(file);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.file_name).toBe("vypyska.csv");
    // Кирилиця мусить дожити до сервера як БАЙТИ — саме її псувало
    // `file.text()`, коли виписка приходила у windows-1251.
    expect(
      Buffer.from(result.payload.file_base64, "base64").toString("utf8"),
    ).toContain("Дата");
  });

  it("відхиляє порожній файл", async () => {
    const result = await readStatementFile(new File([], "empty.xlsx"));
    expect(result).toEqual({
      ok: false,
      error: "Порожній файл. Вибери інший.",
    });
  });

  it("відхиляє файл понад 5 МБ до відправки", async () => {
    const oversized = new File(
      [new Uint8Array(IMPORT_STATEMENT_MAX_FILE_BYTES + 1)],
      "big.xlsx",
    );
    const result = await readStatementFile(oversized);
    expect(result).toEqual({
      ok: false,
      error: "Файл завеликий (максимум 5 МБ). Вибери менший.",
    });
  });

  it("зберігає всі байти виписки рівно на межі розміру", async () => {
    const bytes = Buffer.alloc(IMPORT_STATEMENT_MAX_FILE_BYTES, 0xab);
    bytes.set([0, 255, 13, 10], 0x8000 - 2);
    const file = new File([bytes], "statement.xls");
    expect(await readStatementFile(file)).toEqual({
      ok: true,
      payload: {
        file_base64: bytes.toString("base64"),
        file_name: "statement.xls",
      },
    });
  });

  it("повертає повідомлення, якщо браузер не може прочитати файл", async () => {
    const file = new File(["a,b"], "statement.csv");
    vi.spyOn(file, "arrayBuffer").mockRejectedValue(new Error("read failed"));
    expect(await readStatementFile(file)).toEqual({
      ok: false,
      error: "Не вдалося прочитати файл. Спробуй інший.",
    });
  });

  it("відхиляє порожній результат читання файла, який мав ненульовий розмір", async () => {
    const file = new File(["a,b"], "statement.csv");
    vi.spyOn(file, "arrayBuffer").mockResolvedValue(new ArrayBuffer(0));
    expect(await readStatementFile(file)).toEqual({
      ok: false,
      error: "Не вдалося прочитати файл. Спробуй інший.",
    });
  });

  it("пікер приймає і таблиці, і CSV", () => {
    expect(IMPORT_STATEMENT_FILE_ACCEPT).toContain(".xlsx");
    expect(IMPORT_STATEMENT_FILE_ACCEPT).toContain(".xls");
    expect(IMPORT_STATEMENT_FILE_ACCEPT).toContain(".csv");
  });
});
