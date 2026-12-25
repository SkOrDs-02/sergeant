import { deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createZip, looksLikeZip, readZipText } from "./zip";

const files = [
  { name: "Фінік/Операції.csv", text: "\uFEFFДата,Сума\n2026-12-25,-12.50" },
  { name: "відновлення.json", text: '{"kind":"hub-backup"}' },
];

describe("zip", () => {
  it("читає записане, з кирилицею в назвах і вмісті", async () => {
    const zip = createZip(files);
    expect(looksLikeZip(zip)).toBe(true);
    expect(await readZipText(zip, (n) => n.endsWith(".json"))).toBe(
      files[1]!.text,
    );
    // TextDecoder знімає BOM, тому звіряємо решту тексту.
    expect(await readZipText(zip, (n) => n === files[0]!.name)).toBe(
      files[0]!.text.slice(1),
    );
    expect(await readZipText(zip, () => false)).toBeNull();
  });

  it("контрольна сума збігається з відомим значенням", () => {
    const zip = createZip([{ name: "a", text: "123456789" }]);
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(0xcbf43926);
  });

  it("читає і стиснутий запис (архів зібрали знову)", async () => {
    const text = "повтор ".repeat(500);
    const packed = deflateRawSync(Buffer.from(text));
    expect(inflateRawSync(packed).toString()).toBe(text);
    const stored = createZip([{ name: "x.json", text: "" }]);
    const head = 30 + 6;
    const zip = new Uint8Array(stored.length + packed.length);
    zip.set(stored.subarray(0, head));
    zip.set(packed, head);
    zip.set(stored.subarray(head), head + packed.length);
    const v = new DataView(zip.buffer);
    const central = head + packed.length;
    v.setUint16(central + 10, 8, true);
    v.setUint32(central + 20, packed.length, true);
    v.setUint32(zip.length - 22 + 16, central, true);
    expect(await readZipText(zip, (n) => n === "x.json")).toBe(text);
  });

  it("обірваний архів кидає, а не віддає сміття", async () => {
    const zip = createZip(files);
    await expect(readZipText(zip.slice(0, 60), () => true)).rejects.toThrow(
      "ZIP",
    );
  });
});
