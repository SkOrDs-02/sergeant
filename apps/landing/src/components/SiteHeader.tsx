import { useEffect, useRef, useState } from "react";
import Wordmark from "./Wordmark";
import { useCurrentRoute } from "../lib/currentRoute";

/**
 * У шапці стоїть тільки те, що відповідає на «що це вміє», плюс єдина дія.
 * Якорів більше немає взагалі: секція без URL не існує ні для пошуку, ні
 * для аналітики. Чотири модулі – чотири сторінки, а не один якір.
 */
const PAGE_ITEMS = [
  { href: "/hroshi", label: "Гроші" },
  { href: "/yizha", label: "Їжа" },
  { href: "/zvychky", label: "Звички" },
  { href: "/trenuvannia", label: "Тренування" },
  { href: "/zvyazky", label: "Звʼязки" },
  { href: "/guides", label: "Гайди" },
] as const;

/**
 * Мобільне меню трисекційне: у ньому більше пунктів, ніж у desktop-шапці,
 * бо вертикальний простір тут дешевий, а підвал далеко. Плоский список із
 * десяти однакових рядків читався як стіна – заголовки груп повертають
 * ієрархію. Заголовки саме мітки, не посилання.
 */
const MOBILE_GROUPS = [
  {
    label: "Модулі",
    items: [
      { href: "/hroshi", label: "Гроші" },
      { href: "/yizha", label: "Їжа" },
      { href: "/zvychky", label: "Звички" },
      { href: "/trenuvannia", label: "Тренування" },
      { href: "/zvyazky", label: "Звʼязки" },
      { href: "/pomichnyk", label: "Сержант" },
      { href: "/guides", label: "Гайди" },
    ],
  },
  {
    label: "Проєкт",
    items: [
      { href: "/obitsyanky", label: "Що обіцяю" },
      { href: "/stan", label: "Доповідь про стан" },
      { href: "/pytannya", label: "Питання" },
      { href: "/about", label: "Про проєкт" },
      { href: "/contact", label: "Звʼязок" },
    ],
  },
  // Третя група – питання довіри, а не другорядна юридика: людина, що
  // прийшла з телефона і хвилюється за банківський доступ, до підвалу не
  // доскролить. Desktop-шапка її не має навмисно, там ці сторінки в футері.
  {
    label: "Дані і право",
    items: [
      { href: "/data", label: "Твої дані" },
      { href: "/vyhid", label: "Забрати свої дані" },
      { href: "/privacy", label: "Приватність" },
      { href: "/terms", label: "Умови" },
    ],
  },
] as const;

export default function SiteHeader() {
  const [open, setOpen] = useState(false);
  const current = useCurrentRoute();
  const currentProps = (href: string) =>
    href === current ? ({ "aria-current": "page" } as const) : {};
  const headerRef = useRef<HTMLElement>(null);
  const menuToggleRef = useRef<HTMLElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);

  // Відкрите меню має закриватись і без повторного тапу по бургеру:
  // Escape із клавіатури і тап повз меню – базові очікування від
  // розкривного списку, без них він поводиться як пастка.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (mobileNavRef.current?.contains(document.activeElement)) {
        menuToggleRef.current?.focus();
      }
      setOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const navLink =
    "inline-flex min-h-11 items-center underline-offset-8 transition hover:text-foreground-strong aria-[current=page]:text-foreground-strong aria-[current=page]:underline aria-[current=page]:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

  const mobileNavLink =
    "flex min-h-11 items-center border-t border-cardline text-base font-semibold text-foreground underline-offset-4 aria-[current=page]:underline aria-[current=page]:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

  return (
    <header ref={headerRef} className="relative border-b border-cardline">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-3.5 sm:px-8">
        <Wordmark />
        {/* Десктопна шапка з `lg`, а не з `md`: на 768–1023 шість пунктів і
            кнопка не вміщались, і логотип злипався з «Гроші» (аудит сайту
            2026-10-08, V1). На планшеті працює бургер. */}
        <nav
          aria-label="Головна навігація"
          className="hidden items-center gap-7 text-sm font-semibold text-foreground lg:flex print:hidden"
        >
          {PAGE_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className={navLink}
              {...currentProps(item.href)}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2 print:hidden">
          <a
            href="/beta"
            {...currentProps("/beta")}
            className="hidden min-h-11 items-center bg-foreground-strong px-5 py-2.5 text-sm font-semibold rounded-xl text-background transition hover:bg-ink-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink lg:inline-flex"
          >
            Стати в чергу
          </a>
          <a
            href="/beta"
            {...currentProps("/beta")}
            className="inline-flex min-h-11 items-center bg-foreground-strong px-4 py-2.5 text-sm font-semibold rounded-xl text-background transition hover:bg-ink-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink lg:hidden"
          >
            У чергу
          </a>
          {/* Нативний `<details>`, а не кнопка зі станом: меню відкривається
              і до гідрації, і зовсім без JS (аудит сайту 2026-10-08, F13).
              Після розбиття JS по сторінках (F3) гідрація чекає ще й чанк
              сторінки, і кнопка на React у цей час не робила нічого. React
              лише синхронізує стан і додає закриття по Escape і тапу повз
              меню. Меню позиціюється від `<header>` (`relative`). */}
          <details
            open={open}
            onToggle={(e) => setOpen(e.currentTarget.open)}
            className="group lg:hidden"
          >
            <summary
              ref={menuToggleRef}
              aria-label={open ? "Закрити меню" : "Відкрити меню"}
              className="inline-flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center text-foreground-strong transition hover:bg-cardline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-details-marker]:hidden"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path
                  className="group-open:hidden"
                  d="M4 7 h16 M4 12 h16 M4 17 h16"
                />
                <path
                  className="hidden group-open:block"
                  d="M6 6 18 18 M18 6 6 18"
                />
              </svg>
            </summary>
            <nav
              id="mobile-nav"
              ref={mobileNavRef}
              aria-label="Мобільна навігація"
              className="absolute left-0 right-0 top-full z-10 flex flex-col gap-0 border-b border-cardline bg-background px-5 pb-4 shadow-lg sm:px-8 lg:hidden"
            >
              {MOBILE_GROUPS.map((group) => (
                <div key={group.label} className="flex flex-col">
                  <p className="pt-4 text-xs font-bold text-subtle">
                    {group.label}
                  </p>
                  {/* Явний tabIndex лишає посилання у порядку Tab у WebKit. */}
                  {group.items.map((item) => (
                    <a
                      key={item.href}
                      href={item.href}
                      tabIndex={0}
                      className={mobileNavLink}
                      onClick={() => setOpen(false)}
                      {...currentProps(item.href)}
                    >
                      {item.label}
                    </a>
                  ))}
                </div>
              ))}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
