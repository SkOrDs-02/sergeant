/** @status Active */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import Wordmark from "./Wordmark";

it.each([
  [{}, 24],
  [{ small: true }, 18],
] as const)(
  "рендерить домашнє посилання зі знаком відповідного розміру %j",
  (props, size) => {
    const html = renderToStaticMarkup(createElement(Wordmark, props));
    expect(html).toContain('href="/"');
    expect(html).toContain(`<svg width="${size}" height="${size}"`);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain(">Sergeant</span>");
  },
);
