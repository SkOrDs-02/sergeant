import { getKyivDateParts, parseKyivDate } from "@shared/lib/time/kyivTime";
import { formatDateNumeric, KYIV_TIME_ZONE } from "@shared/lib/time/formatDate";
import { getTxStatAmount } from "../../../../modules/finyk/utils";
import { readFinykStatsContext } from "../../../../modules/finyk/lib/lsStats";
import type { ExportReportAction, ChatActionResult } from "../types";
import { formatNumberUk, kyivDayEndMs, kyivDayStartMs } from "@sergeant/shared";

export function exportReport(action: ExportReportAction): ChatActionResult {
  const { period, from, to } = action.input || {};
  const now = new Date();
  let fromDate: Date;
  let toDate = now;
  if (period === "week") {
    fromDate = new Date(now.getTime() - 7 * 86400000);
  } else if (period === "custom") {
    if (!from || !to) {
      return "Для period=custom потрібні обидві дати from і to у форматі YYYY-MM-DD. Уточни діапазон у користувача.";
    }
    // Межі діапазону — київські доби: від 00:00 дня `from` до 23:59:59.999
    // дня `to` за Києвом (гроші, ADR-0078). `new Date("…T00:00:00")` читав би
    // їх за годинником пристрою, тож підпис «Звіт за …» (він у Києві) на
    // пристрої східніше показував би попередню дату.
    fromDate = new Date(kyivDayStartMs(from));
    toDate = new Date(kyivDayEndMs(to));
  } else {
    // Default: from the 1st of the current Kyiv month (00:00 Kyiv) so the
    // period boundary follows Europe/Kyiv, not the host timezone.
    const { year, month } = getKyivDateParts(now);
    fromDate =
      parseKyivDate(`${year}-${String(month).padStart(2, "0")}-01`) ?? now;
  }
  const fromTs = fromDate.getTime();
  const toTs = toDate.getTime();
  // Банк + ручні записи (канон finyk §5), без прихованих і «не в
  // статистиці»: той самий всесвіт, що в Оглядах і дайджесті.
  const fin = readFinykStatsContext();
  const filtered = fin.txs.filter((t) => {
    const ts = (t.time || 0) * 1000;
    return ts >= fromTs && ts <= toTs && !fin.excludedTxIds.has(t.id || "");
  });
  const expenses = filtered.filter((t) => t.amount < 0);
  const income = filtered.filter((t) => t.amount > 0);
  const totalExpense = expenses.reduce(
    (s, t) => s + getTxStatAmount(t, fin.txSplits),
    0,
  );
  const totalIncome = income.reduce((s, t) => s + t.amount / 100, 0);
  const fromStr = formatDateNumeric(fromDate, { timeZone: KYIV_TIME_ZONE });
  const toStr = formatDateNumeric(toDate, { timeZone: KYIV_TIME_ZONE });
  return [
    `Звіт за ${fromStr} – ${toStr}:`,
    `Дохід: ${formatNumberUk(Math.round(totalIncome))} грн`,
    `Витрати: ${formatNumberUk(Math.round(totalExpense))} грн`,
    `Баланс: ${formatNumberUk(Math.round(totalIncome - totalExpense))} грн`,
    `Операцій: ${filtered.length} (витрат: ${expenses.length}, доходів: ${income.length})`,
  ].join("\n");
}
