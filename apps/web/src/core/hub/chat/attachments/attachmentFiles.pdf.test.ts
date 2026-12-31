import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { ATTACHMENTS_MAX_FILES } from "@sergeant/shared";
import {
  addAttachmentFiles,
  ATTACHMENT_ACCEPT,
  isPdfFile,
  makeThumbnail,
  prepareAttachmentFiles,
} from "./attachmentFiles";

function pdfFile(pages: number, packed = false): File {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`);
  const tree =
    `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>` +
    "<< /Type /Page /Parent 2 0 R >>".repeat(pages);
  let body: Uint8Array;
  if (packed) {
    const z = deflateSync(Buffer.from(tree, "latin1"));
    body = Buffer.concat([
      Buffer.from(
        `%PDF-1.5\n9 0 obj\n<< /Type /ObjStm /Length ${z.length} /Filter /FlateDecode >>\nstream\n`,
      ),
      z,
      Buffer.from("\nendstream\nendobj\n%%EOF\n"),
    ]);
  } else {
    body = Buffer.from(`%PDF-1.4\n2 0 obj\n${tree}\nendobj\n%%EOF\n`, "latin1");
  }
  return new File([body as BlobPart], "plan.pdf", { type: "application/pdf" });
}

describe("PDF у підготовці вкладень", () => {
  it.each(["", "application/octet-stream"])(
    "приймає PDF із файлового менеджера з MIME «%s»",
    async (type) => {
      const original = pdfFile(2);
      const file = new File([original], "Раціон.PDF", { type });

      expect(addAttachmentFiles([], [file])).toEqual({
        files: [file],
        error: null,
      });
      expect(ATTACHMENT_ACCEPT.split(",")).toContain(".pdf");
      expect(await makeThumbnail(file)).toBeNull();
      const result = await prepareAttachmentFiles([file]);
      expect(result).toEqual(await prepareAttachmentFiles([original]));
    },
  );

  it("зберігає ліміт сторінок і для PDF без MIME", async () => {
    const file = new File([pdfFile(11)], "Довгий план.pdf");
    await expect(prepareAttachmentFiles([file])).rejects.toThrow(
      /до 10 сторінок/,
    );
  });

  it("не перевизначає явний MIME іншого формату за розширенням", () => {
    const file = new File(["назва,вага\nЧай,50"], "чай.pdf", {
      type: "text/csv",
    });
    expect(isPdfFile(file)).toBe(false);
  });

  it("не змінює вибір, якщо додавання PDF без MIME перевищить ліміт файлів", () => {
    const current = Array.from({ length: ATTACHMENTS_MAX_FILES }, () =>
      pdfFile(1),
    );
    const extra = new File([pdfFile(1)], "План.pdf");

    const result = addAttachmentFiles(current, [extra]);

    expect(result.files).toEqual(current);
    expect(result.error).toMatch(/Забагато/);
  });

  it("PDF до 10 сторінок іде як є", async () => {
    const { files } = await prepareAttachmentFiles([pdfFile(3)]);
    expect(files[0]!.mime_type).toBe("application/pdf");
    expect(atob(files[0]!.data_base64).startsWith("%PDF-")).toBe(true);
  });

  it("11 сторінок: відмова до відправки", async () => {
    await expect(prepareAttachmentFiles([pdfFile(11)])).rejects.toThrow(
      /до 10 сторінок/,
    );
  });

  it("сторінки в стисненому потоці рахуються теж", async () => {
    await expect(prepareAttachmentFiles([pdfFile(12, true)])).rejects.toThrow(
      /до 10 сторінок/,
    );
  });

  it("порожня обгортка без сторінок: не прочитати", async () => {
    const f = new File(["%PDF-1.7\nnothing"], "x.pdf", {
      type: "application/pdf",
    });
    await expect(prepareAttachmentFiles([f])).rejects.toThrow(/прочитати PDF/);
  });

  it("мініатюри в PDF немає", async () => {
    expect(await makeThumbnail(pdfFile(1))).toBeNull();
  });
});
