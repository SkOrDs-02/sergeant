/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  neighborPantryRowKey,
  pantryListFallback,
  pantryRowButton,
} from "./pantryRowFocus";

const row = (key: string) =>
  `<div data-pantry-row="${key}"><button id="b-${key}">${key}</button></div>`;

describe("pantryRowFocus", () => {
  beforeEach(() => {
    document.body.innerHTML = `<button data-pantry-add="">Продукт</button>${row("a")}${row("b")}${row("c")}`;
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("сусід: наступний, для останнього попередній", () => {
    expect(neighborPantryRowKey("a")).toBe("b");
    expect(neighborPantryRowKey("c")).toBe("b");
    expect(neighborPantryRowKey("немає")).toBeNull();
  });

  it("єдиний видимий рядок сусіда не має", () => {
    document.body.innerHTML = row("a");
    expect(neighborPantryRowKey("a")).toBeNull();
  });

  it("кнопка рядка, а схований фільтром рядок дає null", () => {
    expect(pantryRowButton("b")?.id).toBe("b-b");
    expect(pantryRowButton("x")).toBeNull();
    expect(pantryRowButton(null)).toBeNull();
  });

  it("без рядків: поле пошуку, інакше «Продукт»", () => {
    expect(pantryListFallback()?.textContent).toBe("Продукт");
    document.body.insertAdjacentHTML(
      "beforeend",
      '<input data-pantry-search="" id="q" />',
    );
    expect(pantryListFallback()?.id).toBe("q");
  });
});
