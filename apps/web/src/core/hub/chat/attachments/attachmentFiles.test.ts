/** Status: Active */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ATTACHMENTS_MAX_FILE_BYTES } from "@sergeant/shared";
import {
  makeThumbnail,
  prepareTableFile,
  tableFormatOf,
} from "./attachmentFiles";

afterEach(() => vi.unstubAllGlobals());

describe("підготовка таблиць HubChat", () => {
  it("зберігає байти CSV, якщо файловий менеджер надав загальний тип Excel", async () => {
    const csv = "вправа,повтори\nЖим,12";
    const file = new File([csv], "Тренування.CSV", {
      type: "application/vnd.ms-excel",
    });

    const prepared = await prepareTableFile(file);
    expect(prepared.format).toBe("csv");
    expect(Buffer.from(prepared.data_base64, "base64").toString("utf8")).toBe(
      csv,
    );
  });

  it("розпізнає формат і за MIME, якщо у Blob немає назви", () => {
    expect(tableFormatOf(new Blob([], { type: "text/csv" }))).toBe("csv");
    expect(
      tableFormatOf(
        new Blob([], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      ),
    ).toBe("xlsx");
  });

  it("відхиляє завелику таблицю до читання її байтів", async () => {
    const table = new File(["експорт"], "training.xlsx");
    vi.spyOn(table, "size", "get").mockReturnValue(
      ATTACHMENTS_MAX_FILE_BYTES + 1,
    );
    const read = vi.spyOn(table, "arrayBuffer");

    await expect(prepareTableFile(table)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
});

describe("мініатюра фото HubChat", () => {
  const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });

  it("обмежує довгу сторону до 160 пікселів і звільняє декодоване зображення", async () => {
    const bitmap = { width: 400, height: 800, close: vi.fn() };
    const drawImage = vi.fn();
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toDataURL: vi.fn(() => "data:image/jpeg;base64,AA=="),
    };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });

    await expect(makeThumbnail(file)).resolves.toBe(
      "data:image/jpeg;base64,AA==",
    );
    expect([canvas.width, canvas.height]).toEqual([80, 160]);
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0, 80, 160);
    expect(canvas.toDataURL).toHaveBeenCalledExactlyOnceWith("image/jpeg", 0.6);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("звільняє зображення і повертає порожню мініатюру, коли canvas недоступний", async () => {
    const bitmap = { width: 48, height: 24, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", {
      createElement: vi.fn(() => ({ getContext: () => null })),
    });

    await expect(makeThumbnail(file)).resolves.toBeNull();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
