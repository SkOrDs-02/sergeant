import { describe, expect, it } from "vitest";
import { cleanDictatedText } from "./cleanDictatedText";

describe("cleanDictatedText", () => {
  it("знімає кінцеву пунктуацію Whisper", () => {
    expect(cleanDictatedText("Молоко.")).toBe("Молоко");
    expect(cleanDictatedText(" куряче філе!.. ")).toBe("куряче філе");
  });

  it("не чіпає пунктуацію всередині", () => {
    expect(cleanDictatedText("молоко 2,5%, 1 л")).toBe("молоко 2,5%, 1 л");
  });

  it("сама пунктуація дає порожній рядок", () => {
    expect(cleanDictatedText("...")).toBe("");
  });
});
