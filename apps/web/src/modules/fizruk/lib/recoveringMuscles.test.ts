import { describe, expect, it } from "vitest";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { recoveringMusclesLine } from "./recoveringMuscles";

const ex = (primary: string[], secondary: string[] = []) =>
  ({
    id: primary.join(),
    primaryGroup: "legs",
    muscles: { primary, secondary },
  }) as unknown as RawExerciseDef;

const red = (label: string) => ({ label, status: "red" as const });
const yellow = (label: string) => ({ label, status: "yellow" as const });
const green = (label: string) => ({ label, status: "green" as const });

describe("recoveringMusclesLine", () => {
  it("мовчить, коли все відновилось", () => {
    expect(
      recoveringMusclesLine([ex(["a"])], { a: green("Груди") }),
    ).toBeNull();
  });

  it("червоні мʼязи йдуть першими, повтори з кількох вправ зникають", () => {
    expect(
      recoveringMusclesLine([ex(["a"], ["b"]), ex(["b"])], {
        a: yellow("Груди"),
        b: red("Трицепс"),
      }),
    ).toBe("трицепс, груди");
  });

  it("довгий перелік обрізає до трьох, а один зайвий називає", () => {
    const by = {
      a: red("Сідниці"),
      b: red("Квадрицепс"),
      c: red("Литки"),
      d: yellow("Спина"),
      e: yellow("Прес"),
    };
    expect(recoveringMusclesLine([ex(["a", "b", "c", "d"])], by)).toBe(
      "сідниці, квадрицепс, литки, спина",
    );
    expect(recoveringMusclesLine([ex(["a", "b", "c", "d", "e"])], by)).toBe(
      "сідниці, квадрицепс, литки й ще 2",
    );
  });
});
