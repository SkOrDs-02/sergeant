import { describe, expect, it } from "vitest";
import {
  createToolCallMarkupFilter,
  stripToolCallMarkup,
} from "./toolCallMarkup.js";

const MARKUP =
  "<tool_call>mark_injury<arg_key>site</arg_key><arg_value>Коліно</arg_value></tool_call>";

function stream(text: string, size: number): string {
  const f = createToolCallMarkupFilter();
  let out = "";
  for (let i = 0; i < text.length; i += size) {
    out += f.push(text.slice(i, i + size));
  }
  return out + f.flush();
}

describe("toolCallMarkup", () => {
  it.each([1, 2, 5, 7, 1000])(
    "вирізає виклик, розрізаний на дельти по %i символів",
    (size) => {
      expect(stream(`До. ${MARKUP}Після.`, size)).toBe("До. Після.");
      expect(stream(`${MARKUP}${MARKUP}`, size)).toBe("");
    },
  );

  it.each([1, 3, 1000])("звичайний текст із «<» лишається цілим", (size) => {
    const text = "2 < 3, <b>так</b>, <tool> і хвіст <tool_";
    expect(stream(text, size)).toBe(text);
  });

  it("незакритий виклик не показується", () => {
    expect(stream("Ок. <tool_call>mark_inj", 4)).toBe("Ок. ");
  });

  it("готовий текст: каже, чи щось вирізано", () => {
    expect(stripToolCallMarkup(`Ок.\n${MARKUP}`)).toEqual({
      text: "Ок.",
      stripped: true,
    });
    expect(stripToolCallMarkup(" Ок ")).toEqual({
      text: " Ок ",
      stripped: false,
    });
  });
});
