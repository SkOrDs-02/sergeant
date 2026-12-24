/**
 * Перевірки готового екрана за `docs/design/design/screen-rules.md`. Статично
 * по JSX цього не видно: рядок збирається з кількох компонентів, а кнопка з
 * кута живе в оболонці.
 *
 * Status: Active
 */
import type { Page } from "@playwright/test";

/** Порушення у вигляді «правило N: що саме». Порожній список = чисто. */
export async function findScreenRuleViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Під модальним аркушем фон інертний: дивимось лише на верхній аркуш.
    const root =
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][aria-modal="true"]',
        ),
      ).at(-1) ?? document.body;

    const visible = (el: Element) => {
      if (el.closest('[aria-hidden="true"], .sr-only, [hidden], [inert]'))
        return false;
      const box = el.getBoundingClientRect();
      return (
        box.width > 1 &&
        box.height > 1 &&
        // Враховує й предків: `opacity: 0` не успадковується в стилях.
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      );
    };
    const all = (selector: string) =>
      Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(visible);
    const textOf = (el: HTMLElement) =>
      (el.innerText || "").trim().replace(/\s+/g, " ");
    const out: string[] = [];

    const solid = all("button").filter((b) => {
      if (
        !textOf(b) ||
        b.hasAttribute("aria-pressed") ||
        b.hasAttribute("role")
      )
        return false;
      const rgb = getComputedStyle(b).backgroundColor.match(/[\d.]+/g);
      if (!rgb) return false;
      const [r = 255, g = 255, bl = 255, alpha = 1] = rgb.map(Number);
      return alpha === 1 && Math.max(r, g, bl) < 60;
    });
    if (solid.length > 1)
      out.push(`правило 1: суцільні кнопки ${solid.map(textOf).join(" | ")}`);

    const headings = all("h1, h2, h3").map(textOf).filter(Boolean);
    const twice = headings.filter((h, i) => headings.indexOf(h) !== i);
    if (twice.length)
      out.push(`правило 2: заголовок двічі ${twice.join(" | ")}`);

    const deletes = all("button").filter((b) => /^Видалити/.test(textOf(b)));
    if (deletes.length > 1)
      out.push(`правило 5: кнопок «Видалити» ${deletes.length}`);

    for (const el of all(
      ".text-style-display, .text-style-headline, .text-hero",
    )) {
      if (/^(–|—|0\s*\/\s*0|0 із 0)$/.test(textOf(el)))
        out.push(`правило 9: головне число «${textOf(el)}»`);
    }

    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const { data, parentElement } = texts.currentNode as Text;
      const iso = data.match(/\b\d{4}-\d{2}-\d{2}\b/);
      if (!iso || !parentElement || !visible(parentElement)) continue;
      out.push(`правило 15: дата ${iso[0]}`);
      break;
    }

    return out;
  });
}
