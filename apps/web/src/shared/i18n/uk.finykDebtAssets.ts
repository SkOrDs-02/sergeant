/** @status Active */

/**
 * Фінік: пакет IW3 «Активи: борги, заощадження, готівка» — платіж по боргу з
 * картки, переплата, архів погашених, нагадування про термін, надходження від
 * активів, закриття активу, готівка у зворотний бік.
 *
 * AI-CONTEXT: винесено окремим файлом, бо `uk.finyk.ts` стоїть під
 * `max-lines: 600` (Hard Rule #18). Спредиться в `messages.finyk` через
 * `finykPageMessages`; ключ верхнього рівня (`debtAssets`) не повинен
 * збігатися з ключами `uk.finyk.ts`.
 */
export const finykDebtAssetsMessages = {
  debtAssets: {
    // Картка боргу / дебіторки
    paidLabel: "Сплачено",
    receivedLabel: "Отримано",
    ofJoiner: "з",
    overpaid: "переплата",
    settled: "Погашено",
    dueToday: "Термін сьогодні",
    dueTomorrow: "Термін завтра",
    dueIn: "Термін через {n} {unit}",
    overdue: "Прострочено на {n} {unit}",
    addPayment: "Внести платіж",
    addReceipt: "Отримав платіж",
    addPaymentAria: "Внести платіж по «{name}»",
    addReceiptAria: "Отримав платіж від «{name}»",
    archive: "Перенести в архів",
    archiveAria: "Перенести «{name}» в архів",
    restore: "Повернути",
    restoreAria: "Повернути «{name}» з архіву",
    archivedGroup: "Погашені ({n})",
    archivedToast: "«{name}» перенесено в архів",
    restoredToast: "«{name}» повернуто з архіву",
    // Форма платежу
    paymentTitle: "Внести платіж",
    receiptTitle: "Отримав платіж",
    paymentDescription:
      "Операція створиться й одразу привʼяжеться до «{name}».",
    amountLabel: "Сума, ₴",
    amountInvalid: "Вкажи суму більше 0 ₴",
    dateLabel: "Дата",
    accountLegend: "Рахунок",
    accountNone: "Без рахунку",
    accountCash: "Готівка",
    noteLabel: "Нотатка",
    noteHint: "Необовʼязково",
    overRest: "Це більше за залишок {rest}",
    save: "Внести",
    saveReceipt: "Записати",
    cancel: "Скасувати",
    paymentToast: "Платіж {amount} по «{name}» внесено",
    receiptToast: "Отримано {amount} від «{name}»",
    paymentUndoneToast: "Платіж скасовано",
    paymentExpenseNote: "Платіж по боргу «{name}»",
    receiptExpenseNote: "Платіж від «{name}»",
    // Надходження від активів
    inflowsTitle: "Найближчі надходження",
    inflowCoupon: "Купон",
    inflowMaturity: "Погашення",
    inflowDepositEnd: "Кінець депозиту",
    inflowDaysLeft: "через {n} {unit}",
    inflowToday: "сьогодні",
    // Закриття активу
    reopen: "Відкрити знову",
    reopenAria: "Відкрити знову «{name}»",
    closedToast: "Актив «{name}» закрито",
    reopenedToast: "Актив «{name}» знову відкрито",
    eventDeletedToast: "Подію «{type}» від {date} видалено",
    // Готівка
    cashNegative: "Витрат більше, ніж було готівки: перевір залишок",
    cashNegativeAction: "Звірити",
    cashFlowTitle: "Рух у зворотний бік",
    cashCountDeposits: "Внесення на картку зменшує готівку",
    cashCountDepositsHint:
      "Внесення готівки на картку через термінал чи банкомат віднімається від залишку.",
    cashCountPartial: "Часткова видача банкомата",
    cashCountPartialHint:
      "Якщо банкомат видав менше, ніж списано, різниця повертається на картку й не лишається в готівці.",
    cashDepositRow: "Внесення на картку",
    cashDepositNotCash: "Це не внесення готівки",
    cashDepositsTitle: "Внесення на картку",
    // Копія на сторінці Активів
    fxExcludedAction: "Вказати курс",
    networthExplain:
      "Капітал це активи мінус борги. Додай рахунок, готівку чи вклад, і тут зʼявиться число.",
    networthAddAsset: "Додати актив",
    currencyUah: "₴",
  },
} as const;
