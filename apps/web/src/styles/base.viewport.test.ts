import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const baseCss = readFileSync(new URL("./base.css", import.meta.url), "utf8");
const utilitiesCss = readFileSync(
  new URL("./utilities.css", import.meta.url),
  "utf8",
);
const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
const animationsCss = readFileSync(
  new URL("./animations.css", import.meta.url),
  "utf8",
);

describe("app viewport shell CSS contract", () => {
  it("locks document scrolling without fixing #root to WebKit's inset viewport", () => {
    expect(baseCss).toMatch(/html,\s*body\s*{[^}]*overflow:\s*hidden/s);
    expect(baseCss).toMatch(/#root\s*{[^}]*height:\s*100dvh/s);
    expect(baseCss).not.toMatch(/#root\s*{[^}]*position:\s*fixed/s);
    expect(baseCss).not.toMatch(/#root\s*{[^}]*inset:\s*0/s);
  });

  it("lets iOS paint an opaque status bar instead of covering the story controls", () => {
    const html = readFileSync(
      new URL("../../index.html", import.meta.url),
      "utf8",
    );
    expect(html).not.toMatch(
      /<meta\b[^>]*apple-mobile-web-app-status-bar-style[^>]*black-translucent/i,
    );
    expect(html).toContain("viewport-fit=cover");
  });

  it("uses legacy vh for the full safe-area height in standalone PWA mode", () => {
    expect(baseCss).toMatch(
      /@media\s*\(display-mode:\s*standalone\)\s*{\s*html,\s*body,\s*#root\s*{[^}]*height:\s*100vh/s,
    );
  });

  it("caps standalone height when WebKit includes the opaque status bar in vh", () => {
    expect(baseCss).toMatch(
      /@media\s*\(display-mode:\s*standalone\)[^{]*{[^}]*max-height:\s*calc\(100dvh \+ var\(--safe-area-top\)\)/s,
    );
  });

  it("sizes app shells from the CSS root instead of visualViewport", () => {
    expect(utilitiesCss).toMatch(/@utility h-app-dvh\s*{[^}]*height:\s*100%/s);
    expect(utilitiesCss).not.toContain("var(--app-dvh");
  });

  it("uses the exact page mesh for the exposed iOS window canvas", () => {
    expect(themeCss).toContain("--app-mesh-background:");
    expect(themeCss).toMatch(
      /\.bg-mesh\s*{[^}]*background:\s*var\(--app-mesh-background\)/s,
    );
    expect(baseCss).toMatch(
      /html\s*{[^}]*background:\s*var\(--app-mesh-background/s,
    );
  });

  /**
   * Регресія — рожеві смуги від застарілої заливки в «Рутині».
   *
   * `fill-mode: both` лишав на корені модуля/хаба вічну identity-трансформу
   * (`matrix(1,0,0,1,0,0)`), бо фінальний кадр збігається з природним станом.
   * Разом із нею лишався промоутнутий композиторний шар, у якому iOS не
   * інвалідує перемальовку: заливка попередньо обраної пігулки лишалась на
   * екрані. Заміряно у Chromium через ланцюг предків — до фікса
   * `transform: matrix(...)`, після — `none`.
   */
  it("не лишає залишкову трансформу на корені модуля після входу", () => {
    const moduleEnter = animationsCss
      .split(".module-enter {")[1]
      ?.split("}")[0];
    const hubEnter = animationsCss.split(".hub-enter {")[1]?.split("}")[0];

    expect(moduleEnter).toBeDefined();
    expect(hubEnter).toBeDefined();
    // `backwards` тримає from-стан до старту (гасить спалах), але нічого не
    // лишає після завершення. `both`/`forwards` — саме те, що ламало iOS.
    expect(moduleEnter).toContain("backwards");
    expect(moduleEnter).not.toMatch(/\bboth\b|\bforwards\b/);
    expect(hubEnter).toContain("backwards");
    expect(hubEnter).not.toMatch(/\bboth\b|\bforwards\b/);
  });

  /**
   * Трек нав-бару росте разом із текстом (`min-h-[60px]`, а не `h-[60px]`),
   * тож усе, що стоїть НАД ним, мусить читати ВИМІРЯНУ смугу
   * (`--sgt-bottom-nav-inset`, `useBottomInsetVar`), а `60px` — лише нижня
   * межа через `max()`. Без цього контент і fixed-шари заїжджають під нав на
   * 200% кореневого тексту (low-vision).
   */
  it("тримає відступи над нав-баром на виміряній висоті, а 60px лишає нижньою межею", () => {
    for (const name of ["fizruk-above-tabbar", "bottom-nav-height-var"]) {
      const block = utilitiesCss
        .split(`@utility ${name}`)[1]
        ?.split("@utility")[0];
      expect(block, name).toBeDefined();
      expect(block, name).toContain("--sgt-bottom-nav-inset");
      expect(block, name).toContain("max(");
    }
  });

  it("does not paint an out-of-flow apron below the bottom nav", () => {
    const bottomNavUtility = utilitiesCss
      .split("@utility bottom-nav-shell")[1]
      ?.split("@utility no-scrollbar")[0];

    expect(bottomNavUtility).toBeDefined();
    expect(bottomNavUtility).not.toContain("&::after");
    expect(bottomNavUtility).not.toContain("&::before");
    expect(bottomNavUtility).not.toContain("height: 4rem");
    expect(bottomNavUtility).not.toContain("top: 100%");
    expect(bottomNavUtility).not.toContain("position: fixed");
  });
});
