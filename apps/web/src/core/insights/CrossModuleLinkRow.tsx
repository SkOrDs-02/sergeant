/**
 * Last validated: 2026-08-05
 * Status: Active
 *
 * Компактний рядок звʼязку — згорнутий вигляд другого й наступних звʼязків
 * у секції на `/insights`. Тап розгортає його у повну `CrossModuleLinkCard`
 * на місці.
 *
 * AI-CONTEXT: це реалізація принципу П2 анти-слоп плану («ієрархія густини
 * замість однорідної сітки», `docs/design/design/anti-slop-strategy.md`),
 * а не просто економія пікселів. Три однакові картки стверджують, що три
 * звʼязки рівноцінні, — а вони не рівноцінні: `notablePairsFromSeries`
 * повертає їх упорядкованими за силою. Густина ранжує, однорідна сітка
 * зрівнює.
 *
 * Чому не таб «Звʼязки / Звіти» (розглядалось і відхилено власником
 * 2026-08-05): таб зрівняв би звʼязки зі звітами одразу після того, як
 * сторінку перейменували на «Звʼязки» саме через їхню цінність, і сховав би
 * стан мовчання — а він має бути видимим за каноном §6. Рядок не ховає
 * нічого: видно, що звʼязок є, з ким він і наскільки впевнений.
 */
import { useState } from "react";
import { Icon } from "@shared/components/ui/Icon";
import { evidenceReturn } from "./EvidenceDayRow";
import {
  CrossModuleLinkCard,
  type CrossModuleLinkCardProps,
} from "./CrossModuleLinkCard";
import { daysOfWindow, linkTitle } from "./crossModuleLinkCopy";
import { gradeCrossModuleLink, tierWord } from "./crossModuleLinkTiers";

/**
 * Згорнутий звʼязок, який розгортається в повну картку.
 *
 * Стан живе тут, а не в секції: рядки незалежні один від одного, тож
 * розгортання другого не має нічого знати про третій.
 */
export function CrossModuleLinkRow(props: CrossModuleLinkCardProps) {
  const [open, setOpen] = useState(() =>
    Boolean(evidenceReturn(props.poleA, props.poleB)),
  );
  const { poleA, poleB, observations, strength, grade, checks } = props;

  // Той самий градієнт, що і в картці. Якщо звʼязку не видно, ступеня немає
  // — рядок тоді не стверджує нічого, крім самої пари.
  const tier = gradeCrossModuleLink(
    grade?.n ?? observations,
    grade?.r ?? strength,
    checks,
  );

  if (open) return <CrossModuleLinkCard {...props} headingAs="h3" />;

  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-expanded={false}
      // Мова H: рядок на hairline, без боксу.
      className="flex min-h-14 w-full items-center gap-3 border-t border-line py-2 text-left focus-ring"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-style-body font-semibold leading-snug text-text">
          {linkTitle(poleA, poleB)}
        </span>
        <span className="mt-0.5 block text-style-label tnum text-muted">
          {daysOfWindow(observations)}
          {tier !== null && ` · ${tierWord(tier).toLowerCase()}`}
        </span>
      </span>
      <Icon name="chevron-right" size="sm" className="text-muted" aria-hidden />
    </button>
  );
}
