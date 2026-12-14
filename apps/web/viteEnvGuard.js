// sec-51: усе з префіксом `VITE_` Vite вшиває в публічний JS-бандл. Імʼя з
// INTERNAL / SECRET / PRIVATE означає, що змінна несе креденшел (приклад:
// `VITE_INTERNAL_API_KEY`, bearer до `/api/internal/*`), тож прод-білд з нею
// падає, а не мовчки публікує ключ. Dev-білд не гейтиться: там такий ключ
// допустимий за `docs/engineering/integrations/env-vars.md`.

const SECRET_NAME_PATTERN = /INTERNAL|SECRET|PRIVATE/;

/**
 * Повертає імена `VITE_*`-змінних, схожих на секрет.
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function findSecretLikeViteEnvNames(env) {
  return (
    Object.keys(env)
      .filter((name) => name.startsWith("VITE_"))
      // Порожнє значення нічого не вшиває, тож не валить білд
      // (`VITE_INTERNAL_API_KEY=` у .env.local).
      .filter((name) => env[name] !== undefined && env[name] !== "")
      .filter((name) => SECRET_NAME_PATTERN.test(name.slice("VITE_".length)))
      .sort()
  );
}

/**
 * Кидає помилку, якщо це прод-білд (mode=production або Vercel) і серед
 * env є `VITE_*`-змінна з секретним іменем.
 * @param {{ mode: string; command?: string; env: Record<string, string | undefined>; processEnv?: Record<string, string | undefined> }} options
 */
export function assertNoSecretViteEnv({ mode, command, env, processEnv }) {
  const procEnv = processEnv ?? {};
  if (command !== undefined && command !== "build") return;
  const isProdBuild = mode === "production" || Boolean(procEnv.VERCEL);
  if (!isProdBuild) return;
  const names = findSecretLikeViteEnvNames({ ...procEnv, ...env });
  if (names.length === 0) return;
  throw new Error(
    `[sergeant] sec-51: прод-білд вшив би в публічний бандл змінні ${names.join(", ")}. ` +
      "Префікс VITE_ робить значення видимим у браузері; прибери їх з env " +
      "(Vercel, .env) або перейменуй без VITE_, якщо вони потрібні лише серверу.",
  );
}
