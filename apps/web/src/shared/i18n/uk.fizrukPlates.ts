/** @status Active */

/**
 * Фізрук: диски на штангу й розминкові підходи (спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`).
 *
 * Окремий файл каталогу через `max-lines: 600`, як `uk.fizrukSetType.ts`;
 * спредиться через `uk.fizrukSession.ts`. Ключ `plates` не повинен
 * збігатися з ключами сусідніх каталогів.
 */
export const fizrukPlatesMessages = {
  plates: {
    kg: "кг",
    perSide: "На бік: {plates}",
    barOnly: "Лише гриф",
    belowBar: "Менше за гриф {bar}",
    nearest: "Цю вагу не зібрати. Найближча: {weights}",
    or: "або",
    /** «Розминка» у сесії вже означає чекліст, тому назва повна. */
    warmupTitle: "Розминкові підходи",
    menuItem: "Диски й розминкові підходи",
    workingWeight: "Робоча вага {weight}",
    noWeight: "Впиши вагу робочого підходу, від неї рахується розминка.",
    tooLight: "Робоча вага не більша за гриф, тож розминкових підходів немає.",
    allDone: "Розминкові підходи зроблено.",
    add: "Додати",
    update: "Оновити",
    remove: "Прибрати",
    settings: "Гриф і диски",
    settingsAll: "{bar}, усі диски",
    settingsWithout: "{bar}, без {plates}",
    settingsNone: "{bar}, без дисків",
    barLabel: "Вага грифа",
    platesLabel: "Диски, які є в залі",
  },
};
