import { describe, expect, it } from "vitest";
import { render } from "./entry-server";
import { ROUTE_PAGES } from "./routing/routes";

/**
 * Гейт ритму сайту (ресьорч слопу 2026-12-22, рішення власника «всі»).
 * `copy.slop.test.ts` ловить конструкції в одному реченні; тут дві ознаки,
 * які видно лише на сторінці чи на сайті загалом:
 *
 *  - двокрапка як єдиний спосіб зʼєднати дві думки. На проді 2026-12-22 її
 *    мали 26 % речень сайту, на пʼяти сторінках понад 35 %;
 *  - той самий розділ-заперечення («Чого модуль не робить») на десяти
 *    сторінках із двадцяти девʼяти. Межа стоїть поруч із функцією, якої
 *    стосується; окремий розділ лишився на трьох сторінках модулів.
 *
 * Рахуємо на відрендереній сторінці, а не на джерелі: у JSX речення
 * розірване переносами рядків, і частка виходила б хибною.
 */
const COLON_SHARE_MAX = 0.35;
/** На короткій сторінці одне речення важить 10 %, частка там нічого не каже. */
const MIN_SENTENCES = 10;
const MIN_WORDS = 4;

const LIMIT_HEADING = /^(?:Чого |Що тут не)/u;
const LIMIT_HEADING_PAGES = ["/hroshi", "/trenuvannia", "/yizha"];

const LEGAL = new Set(["/privacy", "/terms"]);

const INLINE = /<\/?(?:a|b|strong|em|i|span|time|code|br)(?=[\s/>])[^>]*>/g;

function decode(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function mainHtml(html: string): string {
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0];
  if (!main) throw new Error("на сторінці немає <main>");
  return main.replace(/<!--[\s\S]*?-->/g, "");
}

function plain(html: string): string {
  return decode(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function headings(html: string): string[] {
  return [...mainHtml(html).matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/g)].map(
    (m) => plain(m[2] ?? ""),
  );
}

/** Завершені речення від чотирьох слів; заголовки, підписи й nav не рахуємо. */
function sentences(html: string): string[] {
  return mainHtml(html)
    .replace(/<(nav|svg|h[1-6])[\s>][\s\S]*?<\/\1>/g, "\n")
    .replace(INLINE, "")
    .split(/<[^>]+>/)
    .flatMap((block) => plain(block).split(/(?<=[.!?…])\s+/u))
    .filter(
      (s) =>
        /[.!?…]$/u.test(s) &&
        (s.match(/[\p{L}\p{N}ʼ-]+/gu) ?? []).length >= MIN_WORDS,
    );
}

const pages = Object.keys(ROUTE_PAGES).map((route) => ({
  route,
  html: render(route, "https://example.test").html,
}));

describe("розбір сторінки", () => {
  const html =
    "<main><h2>Чого тут немає</h2><p>Перше речення: <a href='/x'>з лінком</a> тут. Коротке. Друге речення <b>без</b> знака є.</p><ul><li>пункт без крапки в кінці</li></ul></main>";
  it("речення цілі попри вкладені теги, заголовки й уривки не рахуються", () => {
    expect(sentences(html)).toEqual([
      "Перше речення: з лінком тут.",
      "Друге речення без знака є.",
    ]);
  });
  it("заголовок читається окремо", () => {
    expect(headings(html)).toEqual(["Чого тут немає"]);
  });
});

describe("двокрапка не єдиний спосіб зʼєднати думки", () => {
  for (const { route, html } of pages) {
    if (LEGAL.has(route)) continue;
    it(route, () => {
      const all = sentences(html);
      const withColon = all.filter((s) => s.includes(":"));
      if (all.length < MIN_SENTENCES) return;
      expect(
        withColon.length / all.length,
        `${route}: ${withColon.length} із ${all.length} речень із двокрапкою:\n${withColon.join("\n")}`,
      ).toBeLessThanOrEqual(COLON_SHARE_MAX);
    });
  }
});

describe("розділ «Чого X не робить» лише на сторінках модулів", () => {
  it("заголовок цієї форми є рівно там, де домовились", () => {
    const hits = pages
      .filter(({ html }) => headings(html).some((h) => LIMIT_HEADING.test(h)))
      .map(({ route }) => route)
      .sort();
    expect(hits).toEqual(LIMIT_HEADING_PAGES);
  });
});
