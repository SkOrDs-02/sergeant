/** @status Active — дані чанка каталогу гайдів. */
import type routeMeta from "../lib/routeMeta.json";

/**
 * Реєстр гайдів. Один запис – один файл сторінки; нові гайди додаються
 * сюди, у `routing/routes.ts` і `lib/routeMeta.json`. Назва картки береться з `routeMeta.title`: до
 * 2026-09-15 каталог тримав власні формулювання, і той самий гайд мав три
 * імені в трьох місцях (мета, каталог, llms.txt).
 */
export const GUIDES: readonly {
  href: keyof typeof routeMeta;
  module: { href: string; label: string };
  teaser: string;
}[] = [
  {
    href: "/guides/bank-bezpeka",
    module: { href: "/data", label: "Твої дані" },
    teaser:
      "Сім питань до будь-якого фінансового сервісу, перш ніж дати йому доступ, і відповідь Sergeant на кожне.",
  },
  {
    href: "/guides/foto-kalorii",
    module: { href: "/yizha", label: "Їжа" },
    teaser:
      "Що фото впізнає, де починає вгадувати і що Сержант уточнює питаннями. Точність способів від штрихкоду до ока.",
  },
  {
    href: "/guides/cheky",
    module: { href: "/hroshi", label: "Гроші" },
    teaser:
      "Чому QR-код на фіскальному чеку зараз нікуди не веде, що є в чеку понад виписку і як сфотографувати його з першого разу.",
  },
  {
    href: "/guides/kbzhv",
    module: { href: "/yizha", label: "Їжа" },
    teaser:
      "Штрихкод, українська база і рецепти замість щоденного перебирання інгредієнтів. І як порівнювати тижні.",
  },
  {
    href: "/guides/pauza-i-propusk",
    module: { href: "/zvychky", label: "Звички" },
    teaser:
      "Три способи зберегти серію: пауза на дати, причина пропуску і заморозка, яку серія заробляє сама.",
  },
  {
    href: "/guides/ohlyad-dnya",
    module: { href: "/zvychky", label: "Звички" },
    teaser:
      "Що календар Рутини підтягує з інших модулів, крім звичок, і чого там немає.",
  },
  {
    href: "/guides/zamist-chotyryokh-trekeriv",
    module: { href: "/zvyazky", label: "Звʼязки" },
    teaser:
      "Що Sergeant замінює, що переноситься зі старих застосунків (виписки і Strong), що ні (Apple Health, звички та їжа) і коли окремі трекери кращі.",
  },
  {
    href: "/guides/tyzhnevyi-pidsumok",
    module: { href: "/zvyazky", label: "Звʼязки" },
    teaser:
      "Збирається сам при першому відкритті після кінця тижня і охоплює минулий тиждень, тож поточного там ще немає.",
  },
  {
    href: "/guides/kilka-bankiv",
    module: { href: "/hroshi", label: "Гроші" },
    teaser:
      "Monobank підтягується сам, решта карт заходить випискою раз на місяць, і все збирається в одній стрічці.",
  },
  {
    href: "/guides/pryvat24",
    module: { href: "/hroshi", label: "Гроші" },
    teaser:
      "Прямого підключення до Привату поки немає. Виписка файлом Excel або CSV, підказка категорії з колонки банку і перевірка дублів до збереження.",
  },
  {
    href: "/guides/silpo",
    module: { href: "/hroshi", label: "Гроші" },
    teaser:
      "Звʼязаний акаунт приносить чеки по позиціях: сума ділиться за категоріями, продукти йдуть у комору Їжі.",
  },
  {
    href: "/guides/monobank",
    module: { href: "/hroshi", label: "Гроші" },
    teaser:
      "Персональний токен за хвилину, таблиця «бачить / не може» і як усе відкликати одним кліком.",
  },
];
