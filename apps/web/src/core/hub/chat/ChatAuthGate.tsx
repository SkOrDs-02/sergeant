/**
 * Last validated: 2026-08-23
 * Status: Active
 *
 * `ChatAuthGate` — те, що бачить НЕЗАЛОГІНЕНИЙ відвідувач замість поля
 * вводу чату.
 *
 * AI-CONTEXT: `/api/chat` стоїть за `requireSession()` — анонімного AI
 * немає навмисно (аудит `ai-abuse-2026-08-05.md`, A1), і це рішення
 * НЕ послаблюється. Проблема була не в гейті, а в тому, що продукт про
 * нього мовчав: хаб показував «Відкрити AI-асистента», давав набрати
 * запитання і відповідав «Помилка: Доступ заборонено.» — без жодного
 * входу поруч (browser QA 2026-08-23). Тепер вартість названо ДО того,
 * як людина щось вкладе, і поруч стоїть кнопка входу.
 *
 * Живе на місці composer-а, а не окремим модальним вікном: історія
 * розмови (якщо вона лишилась із попередньої сесії) має бути видимою —
 * гейт відбирає ввід, а не читання.
 *
 * Звичайний `<a href>`, не `<Link>` — той самий компроміс, що в
 * `ChatUsageCounter`: `HubChat` монтується поза `<Router>` у частині
 * юніт-тестів, а повна навігація на екран входу тут доречна.
 */
import { SIGN_IN_PATH } from "../../app/appPaths";

/* eslint-disable sergeant-design/no-cyrillic-jsx-literal --
   Каталог `shared/i18n/uk.ts` уперся в `max-lines: 600` (Hard Rule #18), і
   три нових ключі його перетинають. Копія лишається тут інлайном, як уже
   зроблено для `PaywallModal` у `HubChat.tsx`; винесення — разом із
   декомпозицією каталогу, окремою правкою. */
export function ChatAuthGate() {
  return (
    <div
      role="note"
      data-testid="chat-auth-gate"
      className="max-h-full overflow-y-auto mx-auto w-full max-w-lg border-t border-line bg-bg px-4 py-4 space-y-3"
    >
      <div>
        <div className="space-y-1">
          <p className="text-style-body font-semibold text-text">
            Сержант працює після входу
          </p>
          <p className="text-style-body text-muted leading-snug">
            Сержант відповідає на основі твоїх даних, тому потрібен акаунт.
          </p>
        </div>
      </div>
      <a
        href={SIGN_IN_PATH}
        data-testid="chat-auth-gate-signin"
        className="flex min-h-11 w-full items-center justify-center rounded-lg bg-text text-style-label font-semibold text-bg focus-ring"
      >
        Увійти в акаунт
      </a>
      <a
        href="/capabilities"
        className="focus-ring flex min-h-11 items-center justify-center text-style-label font-semibold text-text underline"
      >
        Що можна записати вручну
      </a>
    </div>
  );
}
/* eslint-enable sergeant-design/no-cyrillic-jsx-literal */
