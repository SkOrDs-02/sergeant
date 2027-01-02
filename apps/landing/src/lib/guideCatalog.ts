// Status: Active.
import type { ROUTE_META } from "./pageMeta";

/**
 * Порядок груп той самий, що в шапці сайту: гайд шукають через модуль, з
 * якого прийшли. При девʼятьох гайдах плоский список читався як безлад –
 * фінансові стояли на позиціях 1, 3, 8 і 9 просто тому, що в такому
 * порядку дописувались.
 */
export const GUIDE_GROUPS = [
  { href: "/hroshi", label: "Гроші" },
  { href: "/yizha", label: "Їжа" },
  { href: "/zvychky", label: "Звички" },
  { href: "/zvyazky", label: "Звʼязки" },
  { href: "/data", label: "Твої дані" },
] as const;

/**
 * Реєстр гайдів. Один запис – один файл сторінки; нові гайди додаються
 * сюди і в реєстр routing/routes.ts. Назва картки береться з `routeMeta.title`: до
 * 2026-09-15 каталог тримав власні формулювання, і той самий гайд мав три
 * імені в трьох місцях (мета, каталог, llms.txt).
 */
export const GUIDES: {
  href: Extract<keyof typeof ROUTE_META, `/guides/${string}`>;
  groupHref: (typeof GUIDE_GROUPS)[number]["href"];
  teaser: string;
}[] = [
  {
    href: "/guides/bank-bezpeka",
    groupHref: "/data",
    teaser:
      "Сім питань до будь-якого фінансового сервісу, перш ніж дати йому доступ, і відповідь Sergeant на кожне.",
  },
  {
    href: "/guides/foto-kalorii",
    groupHref: "/yizha",
    teaser:
      "Що фото впізнає, де починає вгадувати і що Сержант уточнює питаннями. Точність способів від штрихкоду до ока.",
  },
  {
    href: "/guides/cheky",
    groupHref: "/hroshi",
    teaser:
      "Чому QR-код на фіскальному чеку зараз нікуди не веде, що є в чеку понад виписку і як сфотографувати його з першого разу.",
  },
  {
    href: "/guides/kbzhv",
    groupHref: "/yizha",
    teaser:
      "Штрихкод, українська база і рецепти замість щоденного перебирання інгредієнтів. І як порівнювати тижні.",
  },
  {
    href: "/guides/pauza-i-propusk",
    groupHref: "/zvychky",
    teaser:
      "Три способи зберегти серію: пауза на дати, причина пропуску і заморозка, яку серія заробляє сама.",
  },
  {
    href: "/guides/ohlyad-dnya",
    groupHref: "/zvychky",
    teaser:
      "Що календар Рутини підтягує з інших модулів, крім звичок, і чого там немає.",
  },
  {
    href: "/guides/zamist-chotyryokh-trekeriv",
    groupHref: "/zvyazky",
    teaser:
      "Що Sergeant замінює, що переноситься зі старих застосунків (виписки і Strong), що ні (Apple Health, звички та їжа) і коли окремі трекери кращі.",
  },
  {
    href: "/guides/tyzhnevyi-pidsumok",
    groupHref: "/zvyazky",
    teaser:
      "Збирається сам при першому відкритті після кінця тижня і охоплює минулий тиждень, тож поточного там ще немає.",
  },
  {
    href: "/guides/kilka-bankiv",
    groupHref: "/hroshi",
    teaser:
      "Monobank підтягується сам, решта карт заходить випискою раз на місяць, і все збирається в одній стрічці.",
  },
  {
    href: "/guides/pryvat24",
    groupHref: "/hroshi",
    teaser:
      "Прямого підключення до Привату поки немає. Виписка файлом Excel або CSV, підказка категорії з колонки банку і перевірка дублів до збереження.",
  },
  {
    href: "/guides/silpo",
    groupHref: "/hroshi",
    teaser:
      "Звʼязаний акаунт приносить чеки по позиціях: сума ділиться за категоріями, продукти йдуть у комору Їжі.",
  },
  {
    href: "/guides/monobank",
    groupHref: "/hroshi",
    teaser:
      "Персональний токен за хвилину, таблиця «бачить / не може» і як усе відкликати одним кліком.",
  },
];
