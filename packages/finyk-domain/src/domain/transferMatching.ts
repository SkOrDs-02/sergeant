import { CURRENCY, INTERNAL_TRANSFER_ID } from "../constants";
import type { Transaction, TxCategoriesMap } from "./types";

const DEFAULT_MAX_TIME_DELTA_SECONDS = 6 * 60 * 60;
const UAH_CODE = CURRENCY.UAH as number;

/**
 * Фрази, якими Monobank сам описує рух між власними рахунками.
 *
 * AI-CONTEXT: реальні описи виписки рідко містять слово «переказ».
 * Банка → картка: «На білу картку» (між «на» і «картку» стоїть прикметник,
 * тож `на\s+картк` його не ловив), картка ← банка: «Часткове зняття банки
 * «просто»» (прийменника перед «банки» немає взагалі). Тому прикметники
 * між прийменником і «картк…» дозволені (до двох слів), а «зняття /
 * поповнення / закриття банки» — окрема фраза. Прийменники `з/із/на/у`
 * стоять після `(?<!\p{L})`, щоб не ловити їх як кінець іншого слова.
 */
const TRANSFER_MARKER_RE =
  /(?:переказ\p{L}*|перевод\p{L}*|\btransfer\w*\b|між\s+(?:власними\s+)?(?:картк|рахунк)|(?<!\p{L})(?:з|із|на)\s+(?:\p{L}+\s+){0,2}картк|(?<!\p{L})(?:з|із|на|у)\s+банк(?:у|и)?|(?:зняття|поповнення|закриття)\s+(?:\p{L}+\s+)?банк[иу](?!\p{L})|\bjar\b)/iu;

const REAL_INCOME_MARKER_RE =
  /(?:кешбек|cashback|відсот|процент|interest|зарплат|salary)/iu;

export interface TransferMatchOptions {
  txCategories?: TxCategoriesMap | undefined;
  maxTimeDeltaSeconds?: number | undefined;
  /**
   * Id банок Monobank (`mono_jar_id`; він же `accountId` транзакцій банки).
   * Нога з відомої банки лічиться маркером переказу сама по собі: рух
   * картка ↔ банка того ж розміру й часу, що й протилежна нога, є
   * переказом, навіть коли жоден опис не каже «переказ». Без цього
   * списку матчер спирається лише на текст описів.
   */
  jarAccountIds?: ReadonlySet<string> | readonly string[] | undefined;
}

export interface InternalTransferSuggestion {
  outgoing: Transaction;
  incoming: Transaction;
  amountMinor: number;
  timeDeltaSeconds: number;
}

interface MatchEdge extends InternalTransferSuggestion {
  markerCount: number;
}

function accountIdOf(tx: Transaction): string | null {
  const value = tx.accountId ?? tx._accountId;
  return typeof value === "string" && value.trim() ? value : null;
}

function timeSecondsOf(tx: Transaction): number | null {
  const value = Number(tx.time);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value > 10_000_000_000 ? Math.floor(value / 1000) : Math.floor(value);
}

/**
 * Нога валютної картки, перерахована в гривню за курсом НБУ
 * (`normalizeTransaction`, спека finyk-fx-nbu.md): її `amount` уже гривні.
 */
function isNbuConverted(tx: Transaction): boolean {
  return typeof tx["amountUah"] === "number" && tx["fxRate"] != null;
}

/**
 * Валюта, у якій лежить `amount` ноги. Гривневий еквівалент валютної ноги
 * це гривня; інакше валюта РАХУНКУ, якщо сервер її дав (`currencyCode` це
 * валюта операції, і для гривневої ноги доларової покупки він 840). Без
 * поля рахунку лишається старий фолбек на `currencyCode`.
 */
function currencyCodeOf(tx: Transaction): number | null {
  if (typeof tx["amountUah"] === "number") return UAH_CODE;
  const account = tx["accountCurrencyCode"];
  if (typeof account === "number" && Number.isInteger(account) && account > 0)
    return account;
  const value = Number(tx["currencyCode"]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Обмін «валютна картка -> гривнева»: банк міняє за своїм курсом, а
 * валютну ногу ми рахуємо за курсом НБУ, тож суми збігаються лише
 * приблизно. Для такої ноги допуск {@link FX_AMOUNT_TOLERANCE}, для решти
 * сума має збігтися точно.
 */
const FX_AMOUNT_TOLERANCE = 0.03;

function amountsMatch(left: Transaction, right: Transaction): boolean {
  const a = Math.abs(left.amount);
  const b = Math.abs(right.amount);
  if (a === b) return true;
  if (!isNbuConverted(left) && !isNbuConverted(right)) return false;
  return Math.abs(a - b) <= Math.max(a, b) * FX_AMOUNT_TOLERANCE;
}

function descriptionOf(tx: Transaction): string {
  return [tx.description, tx.merchant, tx.note]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .trim();
}

function isAlreadyTransfer(
  tx: Transaction,
  txCategories: TxCategoriesMap,
): boolean {
  return (
    txCategories[tx.id] === INTERNAL_TRANSFER_ID ||
    tx.categoryId === INTERNAL_TRANSFER_ID ||
    tx.type === "transfer"
  );
}

function compareEdges(a: MatchEdge, b: MatchEdge): number {
  if (a.markerCount !== b.markerCount) return b.markerCount - a.markerCount;
  if (a.timeDeltaSeconds !== b.timeDeltaSeconds) {
    return a.timeDeltaSeconds - b.timeDeltaSeconds;
  }
  const aKey = `${a.outgoing.id}:${a.incoming.id}`;
  const bKey = `${b.outgoing.id}:${b.incoming.id}`;
  return aKey.localeCompare(bKey);
}

function bestUnambiguousEdge(
  txId: string,
  edges: readonly MatchEdge[],
): MatchEdge | null {
  const ranked = edges
    .filter((edge) => edge.outgoing.id === txId || edge.incoming.id === txId)
    .sort(compareEdges);
  const first = ranked[0];
  if (!first) return null;
  const second = ranked[1];
  if (
    second &&
    second.markerCount === first.markerCount &&
    second.timeDeltaSeconds === first.timeDeltaSeconds
  ) {
    return null;
  }
  return first;
}

/**
 * Finds high-confidence internal-transfer pairs without changing any data.
 *
 * A suggestion needs opposite signs, equal absolute minor units (within 3%
 * when one leg is converted at the NBU rate, see `amountsMatch`),
 * different account ids, compatible currency, a transfer marker (a
 * transfer-like description on either leg, or one leg living on a known
 * jar — see `jarAccountIds`), and a short time distance. The edge must be
 * the unique best match for both endpoints. Ambiguous groups intentionally
 * produce no result: user-facing analytics must not change on a guess.
 */
export function findInternalTransferSuggestions(
  transactions: readonly Transaction[] | null | undefined,
  options: TransferMatchOptions = {},
): InternalTransferSuggestion[] {
  const list = Array.isArray(transactions) ? transactions : [];
  const txCategories = options.txCategories ?? {};
  const configuredDelta = Number(options.maxTimeDeltaSeconds);
  const maxTimeDeltaSeconds =
    Number.isFinite(configuredDelta) && configuredDelta > 0
      ? configuredDelta
      : DEFAULT_MAX_TIME_DELTA_SECONDS;
  const jarIds =
    options.jarAccountIds instanceof Set
      ? options.jarAccountIds
      : new Set(options.jarAccountIds ?? []);
  const edges: MatchEdge[] = [];
  /**
   * Ноги вже закритих пар (обидві позначені переказом і підходять одна
   * одній). Така операція не може стати ногою ще одного переказу.
   *
   * AI-CONTEXT (фідбек власника 2026-11-19, «перепитує ті ж самі
   * операції»): закрита пара A:B випадала з графа, але ребро A:C до нової
   * операції C лишалось — гілка «добити наполовину позначену пару» бачила A
   * як позначену без партнера й пропонувала A ще раз. Добивання справжньої
   * половинки (A позначена, а B ще ні) лишається: там A у цій множині немає.
   */
  const pairedTransferIds = new Set<string>();

  // Пари шукаються лише всередині вікна часу: перебір усіх пар історії був
  // квадратичним (50 000 операцій - десятки секунд на кожну зміну списку).
  // Усі умови ребра симетричні, тож порядок ніг у парі нічого не міняє.
  const timed = list
    .flatMap((tx, index) => {
      if (!tx || !Number.isFinite(tx.amount) || tx.amount === 0) return [];
      const time = timeSecondsOf(tx);
      return time === null ? [] : [{ tx, time, index }];
    })
    .sort((a, b) => a.time - b.time || a.index - b.index);

  for (let i = 0; i < timed.length; i += 1) {
    const leftEntry = timed[i];
    if (!leftEntry) continue;
    const left = leftEntry.tx;
    for (let j = i + 1; j < timed.length; j += 1) {
      const rightEntry = timed[j];
      if (!rightEntry) continue;
      if (rightEntry.time - leftEntry.time > maxTimeDeltaSeconds) break;
      const right = rightEntry.tx;
      if (left.id === right.id) continue;
      if (Math.sign(left.amount) === Math.sign(right.amount)) continue;
      if (!amountsMatch(left, right)) continue;

      const leftAccountId = accountIdOf(left);
      const rightAccountId = accountIdOf(right);
      if (
        !leftAccountId ||
        !rightAccountId ||
        leftAccountId === rightAccountId
      ) {
        continue;
      }

      const leftCurrency = currencyCodeOf(left);
      const rightCurrency = currencyCodeOf(right);
      if (
        leftCurrency !== null &&
        rightCurrency !== null &&
        leftCurrency !== rightCurrency
      ) {
        continue;
      }

      const timeDeltaSeconds = rightEntry.time - leftEntry.time;

      const leftDescription = descriptionOf(left);
      const rightDescription = descriptionOf(right);
      if (
        REAL_INCOME_MARKER_RE.test(leftDescription) ||
        REAL_INCOME_MARKER_RE.test(rightDescription)
      ) {
        continue;
      }
      const markerCount =
        Number(TRANSFER_MARKER_RE.test(leftDescription)) +
        Number(TRANSFER_MARKER_RE.test(rightDescription)) +
        Number(jarIds.has(leftAccountId) || jarIds.has(rightAccountId));
      if (markerCount === 0) continue;

      const outgoing = left.amount < 0 ? left : right;
      const incoming = left.amount > 0 ? left : right;
      if (
        isAlreadyTransfer(outgoing, txCategories) &&
        isAlreadyTransfer(incoming, txCategories)
      ) {
        // Обидві ноги вже позначені й підходять одна одній — це закрита
        // пара. Запамʼятовуємо її ноги, щоб жодна не отримала нового
        // партнера нижче.
        pairedTransferIds.add(outgoing.id);
        pairedTransferIds.add(incoming.id);
        continue;
      }

      edges.push({
        outgoing,
        incoming,
        amountMinor: Math.abs(outgoing.amount),
        timeDeltaSeconds,
        markerCount,
      });
    }
  }

  // Ребра до вже закритих пар прибираємо ДО вибору найкращого: інакше така
  // нога і сама потрапила б у пропозицію, і робила б неоднозначним
  // справжнього кандидата поруч.
  const openEdges = edges.filter(
    (edge) =>
      !pairedTransferIds.has(edge.outgoing.id) &&
      !pairedTransferIds.has(edge.incoming.id),
  );

  // Ребра кожної операції збираються один раз: пошук найкращого по всіх
  // ребрах для кожного ребра теж був квадратичним.
  const edgesByTx = new Map<string, MatchEdge[]>();
  for (const edge of openEdges) {
    for (const id of new Set([edge.outgoing.id, edge.incoming.id])) {
      const bucket = edgesByTx.get(id);
      if (bucket) bucket.push(edge);
      else edgesByTx.set(id, [edge]);
    }
  }
  const bestByTx = new Map<string, MatchEdge | null>();
  const bestFor = (txId: string): MatchEdge | null => {
    if (!bestByTx.has(txId)) {
      bestByTx.set(txId, bestUnambiguousEdge(txId, edgesByTx.get(txId) ?? []));
    }
    return bestByTx.get(txId) ?? null;
  };

  const accepted = openEdges.filter(
    (edge) =>
      bestFor(edge.outgoing.id) === edge && bestFor(edge.incoming.id) === edge,
  );

  return accepted
    .sort((a, b) => {
      const aTime = Math.min(
        timeSecondsOf(a.outgoing) ?? 0,
        timeSecondsOf(a.incoming) ?? 0,
      );
      const bTime = Math.min(
        timeSecondsOf(b.outgoing) ?? 0,
        timeSecondsOf(b.incoming) ?? 0,
      );
      if (aTime !== bTime) return bTime - aTime;
      return `${a.outgoing.id}:${a.incoming.id}`.localeCompare(
        `${b.outgoing.id}:${b.incoming.id}`,
      );
    })
    .map(({ markerCount: _markerCount, ...suggestion }) => suggestion);
}

/**
 * Stable identity for a suggestion pair, shared by the detection engine,
 * persistence layer (`storageKeys.ts`), and the `TransferSuggestionCard`
 * call site — `${outgoing.id}:${incoming.id}`.
 */
export function transferSuggestionPairKey(
  suggestion: Pick<InternalTransferSuggestion, "outgoing" | "incoming">,
): string {
  return `${suggestion.outgoing.id}:${suggestion.incoming.id}`;
}

export interface TransferSuggestionFilterOptions {
  /**
   * Pair keys permanently rejected via the "Не переказ" action — never
   * re-shown, on this device, regardless of the underlying transactions
   * still matching the detection heuristic.
   */
  rejectedPairKeys?: ReadonlySet<string> | readonly string[] | undefined;
  /**
   * Pair keys snoozed via the "Не зараз" action, mapped to the Kyiv day
   * key (`YYYY-MM-DD`, see `getKyivDayKey()`) the snooze was set on. A
   * pair stays hidden only while `todayKey` still equals its stored day
   * key — once the Kyiv calendar day advances the suggestion is eligible
   * again.
   */
  snoozedPairKeys?: Readonly<Record<string, string>> | undefined;
  /**
   * Id операцій, про які вже відповіли «Не переказ». Пропозиція з будь-якою
   * з них більше не показується, навіть у парі з іншою операцією.
   *
   * AI-CONTEXT (фідбек власника 2026-11-19): відмова за ключем ПАРИ ховала
   * лише цю пару. Щойно приходила нова операція з тією ж сумою, відхилена
   * нога ставала найкращим збігом уже для неї, і людину питали про ту саму
   * операцію вдруге — «не повторюватися» означає памʼятати операції, а не
   * пари.
   */
  reviewedTxIds?: ReadonlySet<string> | readonly string[] | undefined;
  /** Current Kyiv day key (`YYYY-MM-DD`), e.g. from `getKyivDayKey()`. */
  todayKey: string;
}

/**
 * Removes permanently-rejected and still-snoozed pairs from a suggestion
 * list. Pure filter — callers own reading/writing the reject/snooze state
 * (see `Transactions.tsx` + `packages/finyk-domain/src/storageKeys.ts`).
 */
export function filterTransferSuggestions(
  suggestions: readonly InternalTransferSuggestion[],
  options: TransferSuggestionFilterOptions,
): InternalTransferSuggestion[] {
  const rejected =
    options.rejectedPairKeys instanceof Set
      ? options.rejectedPairKeys
      : new Set(options.rejectedPairKeys ?? []);
  const reviewed =
    options.reviewedTxIds instanceof Set
      ? options.reviewedTxIds
      : new Set(options.reviewedTxIds ?? []);
  const snoozed = options.snoozedPairKeys ?? {};
  return suggestions.filter((suggestion) => {
    const key = transferSuggestionPairKey(suggestion);
    if (rejected.has(key)) return false;
    if (
      reviewed.has(suggestion.outgoing.id) ||
      reviewed.has(suggestion.incoming.id)
    ) {
      return false;
    }
    return snoozed[key] !== options.todayKey;
  });
}
