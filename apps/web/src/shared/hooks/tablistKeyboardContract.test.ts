/**
 * Status: Active
 *
 * Гейт на контракт `role="tablist"`: роль без клавіатурної машинерії —
 * обіцянка, яку інтерфейс не виконує.
 *
 * **Чому це потребує саме сканера.** Роль виглядає як оформлення, тож її
 * дописують «щоб скрінрідер зрозумів», не помічаючи, що вона зобовʼязує до
 * стрілок. На момент аудиту 2026-09-13 (знахідка PR-C5) у репо були ТРИ
 * робочі реалізації патерну (`Tabs`, `Segmented`, `ModuleBottomNav`) і
 * ЧОТИРИ місця з роллю без жодної. Тобто помилка не в незнанні — логіка
 * лежала поруч; помилка в тому, що ніщо не звіряло роль із поведінкою.
 *
 * Найдорожчий випадок був у `ModuleSwitcher`: roving tabindex БЕЗ стрілок
 * робив неактивні модулі недосяжними з клавіатури взагалі. Половину патерну
 * там пінив тест, друга половина через це виглядала свідомо пропущеною —
 * саме тому гейт перевіряє ПАРУ, а не окремі половини.
 *
 * Правило: файл із `role="tablist"` має бути канонічним примітивом або
 * стояти у списку нижче з поясненням власної клавіатурної машинерії.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(HERE, "../..");

/**
 * Файли з власною реалізацією стрілок. Кожен рядок є канонічним примітивом
 * або має ширшу логіку (приховування навбару, pending-стан).
 *
 * Це не «дозволені винятки на майбутнє»: новий call-site має взяти `Tabs`,
 * `Segmented` чи `ModuleBottomNav`. Додавати рядок можна лише разом із доказом, що стрілки в
 * тому файлі є і працюють.
 */
const OWN_IMPLEMENTATION = new Map<string, string>([
  ["shared/components/ui/Tabs.tsx", "примітив вкладок, власний onKeyDown"],
  [
    "shared/components/ui/Segmented.tsx",
    "примітив сегментів, власний onKeyDown",
  ],
  [
    "shared/components/ui/ModuleBottomNav.tsx",
    "канонічний навбар з приховуванням і власним roving tabindex",
  ],
  ["core/app/HubBottomNav.tsx", "нижній навбар хабу, власний roving tabindex"],
  [
    "modules/routine/components/RoutineBottomNav.tsx",
    "не свій tablist — передає role пропом у ModuleBottomNav, машинерія там",
  ],
]);

/**
 * Оголошення ролі `tablist` у JSX — у БУДЬ-ЯКІЙ формі.
 *
 * Патерн один на обидві перевірки нижче, і це принципово. Спершу їх було
 * два: скан шукав лише літерал, а перевірка на протухання знала ще й
 * тернарник `role={isTablist ? "tablist" : undefined}` — тобто новий файл
 * з умовною роллю проходив повз вимогу хука, поки та сама форма деінде
 * вважалась валідною. Знахідка рев'ю на PR #1143.
 *
 * Форма навмисно широка (`role=` … `"tablist"` у межах рядка), а не перелік
 * відомих написань: перелік уже раз розійшовся сам із собою і розійдеться
 * знову. Хибне спрацювання тут дешеве — воно лише вимагає канонічний контрол або запис у
 * списку; пропуск коштує мовчазної дірки в гейті.
 */
const TABLIST_ROLE = /role=\{?[^}\n]*"tablist"/;

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      collectSourceFiles(full, out);
      continue;
    }
    if (!/\.tsx?$/.test(entry.name)) continue;
    if (entry.name.includes(".test.") || entry.name.includes(".stories."))
      continue;
    out.push(full);
  }
  return out;
}

/**
 * Прибирає коментарі. Два файли (`BodyAtlasSegGroup`, `PantrySourceTabs`)
 * ЦИТУЮТЬ `role="tablist"`, пояснюючи, чому вони його свідомо НЕ беруть —
 * і це правильні файли, а не порушники.
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

describe("контракт role=tablist ↔ клавіатура", () => {
  const files = collectSourceFiles(WEB_SRC);

  it("сканер бачить достатньо файлів, щоб перевірка щось означала", () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it("кожен tablist має стрілки — свої або з хука", async () => {
    const offenders: string[] = [];
    // На Windows послідовні читання тисяч файлів можуть зайняти весь
    // таймаут тесту. Читаємо групами з обмеженою кількістю відкритих файлів.
    const batchSize = 32;
    for (let index = 0; index < files.length; index += batchSize) {
      const batch = files.slice(index, index + batchSize);
      const sources = await Promise.all(
        batch.map(async (file) => ({
          file,
          code: await readFile(file, "utf8"),
        })),
      );
      for (const { file, code } of sources) {
        if (
          !code.includes("tablist") ||
          !TABLIST_ROLE.test(stripComments(code))
        ) {
          continue;
        }

        const rel = relative(WEB_SRC, file).split("\\").join("/");
        if (OWN_IMPLEMENTATION.has(rel)) continue;

        offenders.push(
          `${rel} — має role="tablist", але не є канонічним контролом і не має перевіреної власної машинерії`,
        );
      }
    }
    expect(offenders).toEqual([]);
  });

  it("патерн ролі ловить УСІ форми оголошення, не лише літерал", () => {
    // Дірка, знайдена рев'ю на PR #1143: скан бачив тільки `role="tablist"`,
    // тож новий файл з умовною роллю проходив повз вимогу хука. Тепер обидві
    // перевірки беруть один патерн — цей тест і стереже, що він широкий.
    for (const form of [
      'role="tablist"',
      'role={"tablist"}',
      'role={isTablist ? "tablist" : undefined}',
      'role={open ? "tablist" : "presentation"}',
    ]) {
      expect(TABLIST_ROLE.test(form), form).toBe(true);
    }
    for (const form of [
      'role="tab"',
      'role="tabpanel"',
      'aria-label="tablist"',
    ]) {
      expect(TABLIST_ROLE.test(form), form).toBe(false);
    }
  });

  it("список власних реалізацій не протух", () => {
    // Запис, чий файл зник або втратив роль, — це вже не виняток, а мертвий
    // рядок, який тихо послабив би гейт для майбутнього файлу з тим шляхом.
    const stale: string[] = [];
    for (const [rel, why] of OWN_IMPLEMENTATION) {
      const full = join(WEB_SRC, rel);
      let code: string;
      try {
        code = stripComments(readFileSync(full, "utf8"));
      } catch {
        stale.push(`${rel} — файл не існує (${why})`);
        continue;
      }
      if (!TABLIST_ROLE.test(code)) {
        stale.push(`${rel} — більше не оголошує role="tablist" (${why})`);
      }
    }
    expect(stale).toEqual([]);
  });
});
