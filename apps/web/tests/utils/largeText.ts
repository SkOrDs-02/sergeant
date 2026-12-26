/**
 * Що ламається при великому шрифті системи: напис на написі або напис за
 * краєм екрана. Міряємо прямокутники самих рядків тексту, а не блоків: блок
 * може стояти на місці, коли його текст уже виліз на сусіда.
 *
 * Status: Active
 */
import type { Page } from "@playwright/test";

export async function findLargeTextProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    /** Дрібний дотик рядків (виносні елементи літер) за накладання не лічимо. */
    const TOUCH_PX = 4;
    type Line = { text: string; el: Element; box: DOMRect };
    const lines: Line[] = [];

    /**
     * Видима частина рядка. `null`: плаваючий шар (свідомо стоїть над
     * сторінкою) або рядок прокручено вгору чи вниз. Нульова ширина лишається:
     * це напис, який предок зрізав цілком.
     */
    const clip = (box: DOMRect, el: Element): DOMRect | null => {
      let { left, right, top, bottom } = box;
      for (let p: Element | null = el; p; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (style.position === "fixed" || style.position === "sticky")
          return null;
        const r = p.getBoundingClientRect();
        if (style.overflowX !== "visible") {
          left = Math.max(left, r.left);
          right = Math.min(right, r.right);
        }
        if (style.overflowY !== "visible") {
          top = Math.max(top, r.top);
          bottom = Math.min(bottom, r.bottom);
        }
      }
      return bottom - top > 1
        ? new DOMRect(left, top, Math.max(0, right - left), bottom - top)
        : null;
    };

    // Горизонтальна стрічка гортається, її край не дефект. Сам екран теж
    // має `overflow-x: auto` (його дає `overflow-y: auto`), тож стрічкою
    // лічимо лише контейнер, нижчий за пів екрана.
    const scrollsSideways = (el: Element) => {
      for (let p: Element | null = el; p; p = p.parentElement)
        if (
          /auto|scroll/.test(getComputedStyle(p).overflowX) &&
          p.clientHeight < window.innerHeight / 2
        )
          return true;
      return false;
    };

    const out: string[] = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const el = node.parentElement;
      const text = node.data.trim().replace(/\s+/g, " ");
      if (!el || !text || el.closest(".sr-only, [hidden], [inert], svg"))
        continue;
      if (
        !el.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      )
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const raw of Array.from(range.getClientRects())) {
        const cut = clip(raw, el);
        if (!cut) continue;
        if (cut.width > 0)
          lines.push({ text: text.slice(0, 40), el, box: cut });
        if (
          raw.right > document.documentElement.clientWidth + 1 &&
          !scrollsSideways(el)
        )
          out.push(`за краєм екрана: «${text.slice(0, 40)}»`);
        // Блок ріже літеру навпіл без трьох крапок.
        else if (
          raw.right - cut.right > TOUCH_PX &&
          getComputedStyle(el).textOverflow !== "ellipsis" &&
          !scrollsSideways(el)
        )
          out.push(`обрізано: «${text.slice(0, 40)}»`);
      }
    }
    for (const [i, a] of lines.entries())
      for (const b of lines.slice(i + 1)) {
        if (a.el === b.el) continue;
        const w =
          Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        // Рядкові бокси вищі за літери, тож по висоті беремо половину рядка.
        const h =
          Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (w > TOUCH_PX && h > Math.min(a.box.height, b.box.height) / 2)
          out.push(`накладання: «${a.text}» і «${b.text}»`);
      }
    return [...new Set(out)];
  });
}
