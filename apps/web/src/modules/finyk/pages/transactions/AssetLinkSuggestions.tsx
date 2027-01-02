/**
 * Картки «Схоже на внесок у …», «Схоже на повернення з …», «Схоже на дохід
 * з …» і «Схоже на купівлю ОВДП / відкриття депозиту» над списком операцій
 * (спеки `finyk-savings-assets.md` і `finyk-investment-suggestions.md`).
 * Нічого не привʼязується без підтвердження; «Ні» більше не пропонує
 * операцію. Без активу потрібного типу картка відкриває форму активу з
 * підставленими з операції типом, валютою, датою й сумою.
 *
 * Рядок з описом, сумою й датою операції — кнопка: відкриває саму операцію
 * (`onOpenTransaction`), щоб перевірити, чи це вона, до «Так» або «Ні».
 */
import { IconButton } from "@shared/components/ui/IconButton";
import { Icon } from "@shared/components/ui/Icon";
import { toDomainAsset } from "../../lib/manualAssetAdapter";
import { useState } from "react";
import { messages } from "@shared/i18n";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { Sheet } from "@shared/components/ui/Sheet";
import { formatNumberUk } from "@sergeant/shared";
import { CURRENCY_SYMBOL } from "@sergeant/finyk-domain/constants";
import { accountAmountOf } from "@sergeant/finyk-domain/lib/foreignAccountTx";
import {
  formatDateTimeShort,
  KYIV_TIME_ZONE,
} from "@shared/lib/time/formatDate";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { cn } from "@shared/lib/ui/cn";
import { localTodayKey } from "@sergeant/finyk-domain/domain/assets";
import type { ManualAsset } from "../../hooks/useStorage";
import {
  HIDDEN_AMOUNT_MASK,
  useBalanceHidden,
} from "../../lib/balanceVisibility";
import { SavingsAssetForm } from "../SavingsAssetForm";
import type {
  SavingsAssetDraft,
  SavingsCurrency,
} from "../../lib/savingsAssetDraft";
import { txAccountCurrency, type AssetLinkSuggestion } from "./useAssetLinks";

const t = messages.finyk.assetSuggestion;

function titleOf(s: AssetLinkSuggestion): string {
  const name = s.assets[0]?.name ?? "";
  if (s.kind === "deposit" && s.assets.length > 0) return t.depositTitle;
  if (s.assets.length === 0 && s.kind) return t.titleNew[s.kind];
  if (s.type === "withdrawal") return t.titleWithdrawal.replace("{name}", name);
  if (s.type === "income") return t.titleIncome.replace("{name}", name);
  return t.title.replace("{name}", name);
}

function acceptLabel(s: AssetLinkSuggestion): string {
  if (s.type === "withdrawal") return t.acceptWithdrawal;
  if (s.type === "income") return t.acceptIncome;
  return t.accept;
}

/** Дата й час операції; рік лише тоді, коли він не поточний. */
function txWhen(s: AssetLinkSuggestion): string {
  const ms = Number(s.tx.time) * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return String(s.tx.date ?? "");
  const year = getKyivDayKey(ms).slice(0, 4);
  return formatDateTimeShort(new Date(ms), {
    timeZone: KYIV_TIME_ZONE,
    withYear: year !== getKyivDayKey().slice(0, 4),
  });
}

/** Чернетка активу з операції: валюта рахунку, курс НБУ, сума, дата, назва. */
function draftFromTx(s: AssetLinkSuggestion): Partial<SavingsAssetDraft> {
  const ms = Number(s.tx.time) * 1000;
  const date =
    Number.isFinite(ms) && ms > 0 ? localTodayKey(new Date(ms)) : undefined;
  const account = txAccountCurrency(s.tx);
  const minor = account
    ? account.amountMinor
    : Math.abs(Math.round(Number(s.tx.amount) || 0));
  return {
    name: String(s.tx.description ?? ""),
    // Кома, як у полях, які людина заповнює сама (`parseDecimal` її приймає).
    invested: (minor / 100).toFixed(2).replace(".", ","),
    ...(date ? { date } : {}),
    ...(account
      ? {
          currency: account.currency as SavingsCurrency,
          fxRate: account.uahPerUnit
            ? String(account.uahPerUnit).replace(".", ",")
            : "",
        }
      : {}),
  };
}

function DepositChoice({
  s,
  create,
  accept,
}: {
  s: AssetLinkSuggestion;
  create: () => void;
  accept: (s: AssetLinkSuggestion, id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const topUp = (
    <Button
      variant="outline"
      size="sm"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      className="h-auto min-h-11 whitespace-normal py-2"
    >
      {t.topUp}
      <Icon name={open ? "chevron-up" : "chevron-down"} size="sm" />
    </Button>
  );
  const add = s.canCreateDeposit !== false && (
    <Button
      variant="outline"
      size="sm"
      className="h-auto min-h-11 whitespace-normal py-2"
      onClick={create}
    >
      {t.newDeposit}
    </Button>
  );
  const opening = s.explicitOpening;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {opening ? add : topUp}
        {opening ? topUp : add}
      </div>
      {open && (
        <div className="grid gap-2">
          {s.assets.map((a) => {
            const end = toDomainAsset(a).deposit?.endDate;
            return (
              <Button
                key={a.id}
                variant="outline"
                size="sm"
                className="h-auto min-h-11 whitespace-normal py-2 [overflow-wrap:anywhere]"
                data-deposit-choice=""
                onClick={() => accept(s, a.id)}
              >
                {a.name} · {a.currency ?? "UAH"}
                {end &&
                  " · " +
                    t.until.replace(
                      "{date}",
                      end.split("-").reverse().join("."),
                    )}
              </Button>
            );
          })}
        </div>
      )}
    </>
  );
}

export function AssetLinkSuggestions({
  suggestions,
  accept,
  reject,
  createFrom,
  onOpenTransaction,
}: {
  suggestions: readonly AssetLinkSuggestion[];
  accept: (s: AssetLinkSuggestion, assetId?: string) => void;
  reject: (s: AssetLinkSuggestion) => void;
  createFrom: (s: AssetLinkSuggestion, asset: ManualAsset) => void;
  /** Відкрити операцію (аркуш деталей), щоб звірити, чи це вона. */
  onOpenTransaction?: (s: AssetLinkSuggestion) => void;
}) {
  const [creating, setCreating] = useState<AssetLinkSuggestion | null>(null);
  const hidden = useBalanceHidden();
  if (suggestions.length === 0 && !creating) return null;
  return (
    <div className="space-y-2" data-testid="finyk-asset-link-suggestions">
      {suggestions.map((s) => {
        const desc = String(s.tx.description ?? "");
        const name = s.assets[0]?.name ?? "";
        const isNew = s.assets.length === 0;
        const depositChoice =
          s.kind === "deposit" && !isNew && s.type === "contribution";
        return (
          <Card key={s.tx.id} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-style-label text-text [overflow-wrap:anywhere]">
                {titleOf(s)}
              </p>
              {depositChoice && (
                <IconButton
                  variant="ghost"
                  aria-label={t.rejectDeposit.replace("{tx}", desc)}
                  onClick={() => reject(s)}
                >
                  <Icon name="close" size="md" aria-hidden />
                </IconButton>
              )}
            </div>
            {(() => {
              const { minor, currencyCode } = accountAmountOf(s.tx);
              const symbol =
                currencyCode === null ? "" : CURRENCY_SYMBOL[currencyCode];
              const amount = hidden
                ? HIDDEN_AMOUNT_MASK
                : [
                    formatNumberUk(Math.abs(minor) / 100, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    }),
                    symbol,
                  ]
                    .filter(Boolean)
                    .join(" ");
              const when = txWhen(s);
              const body = (
                <span className="min-w-0 flex-[1_1_10rem]">
                  <span className="block text-style-caption text-muted">
                    {desc} ·{" "}
                    <span className="inline-block max-w-full">{amount}</span>
                  </span>
                  {when && (
                    <span className="block text-style-caption text-subtle">
                      {when}
                    </span>
                  )}
                </span>
              );
              if (!onOpenTransaction) {
                return <div className="flex">{body}</div>;
              }
              return (
                <button
                  type="button"
                  onClick={() => onOpenTransaction(s)}
                  aria-label={t.openTxAria
                    .replace("{tx}", desc)
                    .replace("{when}", when)}
                  className={cn(
                    "flex w-full flex-wrap items-center gap-2 rounded-lg py-1 text-left [overflow-wrap:anywhere]",
                    "focus-ring pointer-coarse:min-h-[44px] hover:bg-panel",
                  )}
                >
                  {body}
                  <span
                    aria-hidden
                    className="ml-auto shrink-0 text-style-caption text-muted"
                  >
                    {t.openTx} ›
                  </span>
                </button>
              );
            })()}
            {depositChoice ? (
              <DepositChoice
                s={s}
                accept={accept}

                create={() => setCreating(s)}
              />
            ) : (
              <>
                {s.assets.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {s.assets.map((a) => (
                      <Button
                        key={a.id}
                        size="sm"
                        variant="outline"
                        onClick={() => accept(s, a.id)}
                      >
                        {t.acceptInto.replace("{name}", a.name ?? "")}
                      </Button>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  {s.assets.length <= 1 && (
                    <Button
                      className="flex-1"
                      size="sm"
                      tone="ink"
                      variant="solid"
                      onClick={() => (isNew ? setCreating(s) : accept(s))}
                    >
                      {isNew ? t.create : acceptLabel(s)}
                    </Button>
                  )}
                  <Button
                    className="flex-1"
                    size="sm"
                    variant="outline"
                    aria-label={
                      s.assets.length === 1
                        ? t.rejectAria
                            .replace("{tx}", desc)
                            .replace("{name}", name)
                        : t.rejectNewAria.replace("{tx}", desc)
                    }
                    onClick={() => reject(s)}
                  >
                    {t.reject}
                  </Button>
                </div>
              </>
            )}
          </Card>
        );
      })}
      {creating?.kind && (
        <Sheet
          open
          onClose={() => setCreating(null)}
          title={t.createTitle}
          description={t.createHint}
        >
          <SavingsAssetForm
            kind={creating.kind}
            today={localTodayKey()}
            initial={draftFromTx(creating)}
            onAdd={(asset) => {
              createFrom(creating, asset);
              setCreating(null);
            }}
            onCancel={() => setCreating(null)}
          />
        </Sheet>
      )}
    </div>
  );
}
