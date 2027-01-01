/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  focusRestoredPantryRow,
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

  it("повернутий рядок бере фокус, крім відкритого діалогу", () => {
    focusRestoredPantryRow("b");
    expect(document.activeElement?.id).toBe("b-b");
    document.body.insertAdjacentHTML("beforeend", '<div role="dialog"></div>');
    focusRestoredPantryRow("a");
    expect(document.activeElement?.id).toBe("b-b");
  });

  it("рядок сховав фільтр: фокус із підказки йде в список, зі сторінки ні", () => {
    document.body.innerHTML = `<main><input data-pantry-search="" id="q" /><button id="m"></button></main><button id="toast"></button>`;
    document.getElementById("toast")?.focus();
    focusRestoredPantryRow("x");
    expect(document.activeElement?.id).toBe("q");
    document.getElementById("m")?.focus();
    focusRestoredPantryRow("x");
    expect(document.activeElement?.id).toBe("m");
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
