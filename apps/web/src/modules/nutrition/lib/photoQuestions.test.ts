/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { describe, expect, it } from "vitest";
import {
  MAX_PHOTO_QUESTIONS,
  isPortionWeightQuestion,
  splitPhotoQuestions,
} from "./photoQuestions";

describe("isPortionWeightQuestion", () => {
  it.each([
    "Яка приблизна вага страви на тарілці?",
    "Скільки грамів рису на тарілці?",
    "Скільки важить порція?",
    "Яка порція?",
    "Який розмір порції?",
    "Яка у тебе порція курки?",
    "What is the approximate weight?",
  ])("питання про вагу: %s", (q) => {
    expect(isPortionWeightQuestion(q)).toBe(true);
  });

  it.each([
    "Чи використовувалася олія під час приготування, і якщо так, то яка і скільки?",
    "Зі сметаною?",
    "Скільки олії?",
    "Яка начинка у пиріжка?",
    "Сфотографуй таблицю харчової цінності для точності",
    "Чи є соус під куркою?",
  ])("не про вагу: %s", (q) => {
    expect(isPortionWeightQuestion(q)).toBe(false);
  });
});

describe("splitPhotoQuestions", () => {
  it("питання моделі про вагу страви стає підписом поля порції, а не окремим полем", () => {
    expect(
      splitPhotoQuestions(
        [
          "Яка приблизна вага страви на тарілці?",
          "Чи використовувалася олія?",
          "Зі сметаною?",
        ],
        1,
      ),
    ).toEqual({
      portionQuestion: "Яка приблизна вага страви на тарілці?",
      otherQuestions: ["Чи використовувалася олія?", "Зі сметаною?"],
    });
  });

  it("друге питання про вагу всієї страви теж не дублює поле", () => {
    expect(
      splitPhotoQuestions(["Яка порція?", "Скільки важить страва?"], 1),
    ).toEqual({ portionQuestion: "Яка порція?", otherQuestions: [] });
  });

  it("на кількох позиціях вага однієї з них лишається окремим питанням", () => {
    expect(
      splitPhotoQuestions(
        ["Скільки грамів рису?", "Яка вага всієї тарілки?"],
        2,
      ),
    ).toEqual({
      portionQuestion: "Яка вага всієї тарілки?",
      otherQuestions: ["Скільки грамів рису?"],
    });
  });

  it("без питання про порцію поле лишається зі своїм підписом", () => {
    expect(splitPhotoQuestions(["Зі сметаною?"], 1)).toEqual({
      portionQuestion: null,
      otherQuestions: ["Зі сметаною?"],
    });
  });

  it("нічого не відкидає: решта понад ліміт картки лишається в otherQuestions", () => {
    const many = Array.from({ length: 9 }, (_, i) => `Соус ${i}?`);
    const split = splitPhotoQuestions(["Яка вага?", ...many], 1);
    expect(split.portionQuestion).toBe("Яка вага?");
    expect(split.otherQuestions).toHaveLength(9);
    expect(MAX_PHOTO_QUESTIONS).toBeLessThan(9);
  });

  it("D2: питання про порцію конкретного продукту не губляться і не підписують поле тарілки", () => {
    const qs = [
      "Який приблизний розмір порції гречки у грамах?",
      "Скільки грамів котлети?",
      "Яка порція салату?",
    ];
    expect(splitPhotoQuestions(qs, 3)).toEqual({
      portionQuestion: null,
      otherQuestions: qs,
    });
  });

  it("D2: назва позиції з результату робить питання уточненням про неї", () => {
    expect(
      splitPhotoQuestions(["Яка вага порції?", "Яка порція гречки?"], 3, [
        "Гречка варена",
        "Котлета",
      ]),
    ).toEqual({
      portionQuestion: "Яка вага порції?",
      otherQuestions: ["Яка порція гречки?"],
    });
  });

  it.each([
    "Скільки грамів важить порція?",
    "Скільки грамів важить страва?",
    "Скільки грамів важить уся страва?",
    "Скільки важить ця порція?",
    "Скільки грамів становить порція?",
    "Скільки грамів має порція?",
    "Яку вагу має страва?",
    "Яка вага страви?",
  ])("MAJOR-A: «%s» — вага всієї тарілки, поле порції (не qna)", (q) => {
    expect(splitPhotoQuestions([q], 3)).toEqual({
      portionQuestion: q,
      otherQuestions: [],
    });
  });

  it.each([
    "Скільки грамів соусу на страві?",
    "Скільки грамів олії у тарілці?",
    "Яка вага котлети?",
    "Скільки грамів важить рис?",
  ])("MAJOR-A: «%s» — продукт названо, звичайне питання", (q) => {
    expect(splitPhotoQuestions([q], 3)).toEqual({
      portionQuestion: null,
      otherQuestions: [q],
    });
  });

  it.each([
    "Скільки грамів соусу на страві?",
    "Скільки грамів рису в страві?",
    "Скільки важить курка у тарілці?",
  ])("D2: «%s» — про конкретний продукт, а не про всю тарілку", (q) => {
    expect(splitPhotoQuestions([q], 3)).toEqual({
      portionQuestion: null,
      otherQuestions: [q],
    });
  });

  it.each([
    "Яка приблизна вага?",
    "How many grams is the portion?",
    "Яка вага страви на тарілці?",
    "Скільки грамів усього?",
  ])("D2: «%s» на багатопозиційній тарілці — поле порції", (q) => {
    expect(splitPhotoQuestions([q], 3)).toEqual({
      portionQuestion: q,
      otherQuestions: [],
    });
  });

  it("D2: питання без назви продукту про порцію всієї тарілки лишається полем порції", () => {
    expect(
      splitPhotoQuestions(
        ["Який розмір порції у грамах?", "Скільки грамів котлети?"],
        3,
      ),
    ).toEqual({
      portionQuestion: "Який розмір порції у грамах?",
      otherQuestions: ["Скільки грамів котлети?"],
    });
  });

  it("неправильний вхід дає порожній розклад, а не виняток", () => {
    const empty = { portionQuestion: null, otherQuestions: [] };
    expect(splitPhotoQuestions(undefined, 0)).toEqual(empty);
    expect(splitPhotoQuestions(null, 0)).toEqual(empty);
    expect(splitPhotoQuestions([1, "", "  ", "Зі сметаною?"], 1)).toEqual({
      portionQuestion: null,
      otherQuestions: ["Зі сметаною?"],
    });
  });
});
