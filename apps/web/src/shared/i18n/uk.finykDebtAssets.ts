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
    paymentDescription: "«{name}», залишок {rest}",
    methodLegend: "Як пройшов платіж",
    methodCard: "Карткою",
    methodCash: "Готівкою",
    cardHint: "Обери операцію, вона привʼяжеться до боргу.",
    newOperationHint: "Створиться нова операція, привʼязана до боргу.",
    newCardOperationHint:
      "Створиться нова операція. Якщо цей платіж покаже й банк, їх буде дві.",
    noReceipts: "Надходжень за останні 90 днів немає.",
    noPayments: "Витрат за останні 90 днів немає.",
    operationsLabel: "Операції для привʼязки",
    operationsLoading: "Завантаження операцій",
    operationsError: "Не вдалося завантажити операції. Спробуй ще раз.",
    operationsRetry: "Повторити",
    noDescription: "Без опису",
    likelyPayment: "схоже на платіж",
    likelyReceipt: "схоже на повернення",
    link: "Привʼязати",
    allOperations: "Усі операції",
    recordManually: "Немає в списку, записати вручну",
    backToOperations: "Обрати зі списку",
    linkedToast: "Операцію на {amount} привʼязано до «{name}»",
    // Пропозиція привʼязати операцію (Активи й Операції)
    suggestionLabel: "Схоже на платежі за боргами",
    suggestReceipt: "Це повернення боргу «{name}»?",
    suggestPayment: "Це платіж за боргом «{name}»?",
    suggestAccept: "Так, привʼязати",
    suggestReject: "Ні",
    amountLabel: "Сума, ₴",
    amountInvalid: "Вкажи суму більше 0 ₴",
    dateLabel: "Дата",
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
      "Додай рахунок, готівку чи вклад, і тут зʼявиться твій капітал.",
    networthAddAsset: "Додати актив",
    currencyUah: "₴",
  },
} as const;
