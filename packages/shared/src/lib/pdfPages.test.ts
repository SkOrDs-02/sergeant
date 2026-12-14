import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { countPdfPages, isPdfBytes, type PdfInflate } from "./pdfPages";

const enc = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const inflate: PdfInflate = async (b) => {
  try {
    return new Uint8Array(inflateSync(b));
  } catch {
    return null;
  }
};

function plainPdf(pages: number): Uint8Array {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`);
  let s = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  s += `2 0 obj\n<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>\nendobj\n`;
  for (let i = 0; i < pages; i++) {
    s += `${3 + i} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`;
  }
  return enc(`${s}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

/** PDF 1.5: словники сторінок і дерева лише в стисненому потоці. */
function objStmPdf(pages: number): Uint8Array {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`);
  const inner =
    `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>` +
    Array.from({ length: pages }, () => "<< /Type /Page /Parent 2 0 R >>").join(
      "",
    );
  const packed = deflateSync(Buffer.from(inner, "latin1"));
  const head = Buffer.from(
    `%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n` +
      `9 0 obj\n<< /Type /ObjStm /N ${pages + 1} /First 0 /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`,
    "latin1",
  );
  const tail = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");
  return new Uint8Array(Buffer.concat([head, packed, tail]));
}

describe("countPdfPages", () => {
  it("відкритий PDF: /Count кореня", async () => {
    expect(await countPdfPages(plainPdf(3), inflate)).toBe(3);
    expect(await countPdfPages(plainPdf(11), inflate)).toBe(11);
  });

  it("сторінки в стисненому потоці обʼєктів", async () => {
    expect(await countPdfPages(objStmPdf(7), inflate)).toBe(7);
  });

  it("потік не розпакувався: порахувати нічим", async () => {
    expect(await countPdfPages(objStmPdf(7), async () => null)).toBeNull();
  });

  it("без /Count: рахує обʼєкти сторінок", async () => {
    const s =
      "%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Type/Page/Parent 3 0 R >>\nendobj\n";
    expect(await countPdfPages(enc(s), inflate)).toBe(2);
  });

  it("не PDF", async () => {
    expect(isPdfBytes(enc("PNG...."))).toBe(false);
    expect(await countPdfPages(enc("hello /Type /Page"), inflate)).toBeNull();
  });
});
