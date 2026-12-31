import type { MouseEvent } from "react";
import {
  formatLandingStartPayload,
  newLandingRef,
  type LandingPlacement,
} from "@sergeant/shared/lib/landingAttribution";
import { ANALYTICS_EVENTS, LANDING_LOCALE, track } from "../lib/analytics";
import { telegramStartLink } from "../lib/links";

/**
 * Значення `source` з контракту `LANDING_TELEGRAM_CLICKED` у
 * `@sergeant/shared`; водночас це частина `start`-payload-а у deep link, тож
 * канал видно і в PostHog, і в базі бота.
 */
export type CtaPlacement = LandingPlacement;

interface TelegramCtaProps {
  placement: CtaPlacement;
  label?: string;
  /** `inverse` – для кнопки на чорнильному тлі (світла заливка). */
  variant?: "ink" | "inverse";
}

/**
 * Єдина точка конверсії лендінга.
 *
 * Тут навмисно немає форми: Telegram-бот не може написати першим, тому
 * зібраний контакт має сенс лише тоді, коли людина сама відкриє діалог.
 * Клік – остання подія, яку бачить клієнт; далі все відбувається в Telegram.
 *
 * `ref` – одноразовий токен естафети (див. `landingAttribution.ts`). Він іде
 * ОДНАКОВИЙ у два місця: в `href` deep link-а і в payload події кліку. Саме це
 * дозволяє зшити «клікнув на лендінгу» з «натиснув Start у боті», не заводячи
 * жодного персистентного ідентифікатора – лендінг лишається cookieless.
 *
 * Токен народжується в момент кліку і вписується в `href` перед переходом,
 * тож посилання і подія не розходяться. До 2026-10-08 він брався в
 * `useState` під час рендера: пререндер вшивав один токен у статичний HTML
 * для всіх, хто клікав до виконання JS, а клієнтський рендер давав інший, і
 * гідрація на цьому розходженні ламалась (аудит сайту 2026-10-08, F1). У
 * розмітці лишається посилання лише з місцем кнопки; таку форму бот розбирає
 * через `resolveLandingPlacement`.
 */
export default function TelegramCta({
  placement,
  label,
  variant = "ink",
}: TelegramCtaProps) {
  const palette =
    variant === "inverse"
      ? "bg-background text-foreground-strong hover:bg-card focus-visible:outline-ink-text"
      : "bg-foreground-strong text-background hover:bg-ink-hi focus-visible:outline-ink";

  function trackActivation(e: MouseEvent<HTMLAnchorElement>) {
    // Лише середня кнопка відкриває посилання через auxclick.
    if (e.type === "auxclick" && e.button !== 1) return;
    const ref = newLandingRef();
    e.currentTarget.href = telegramStartLink(
      formatLandingStartPayload(placement, ref),
    );
    track(ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED, {
      source: placement,
      locale: LANDING_LOCALE,
      ref,
      path: window.location.pathname,
    });
  }

  return (
    <a
      href={telegramStartLink(placement)}
      target="_blank"
      rel="noreferrer"
      onClick={trackActivation}
      onAuxClick={trackActivation}
      className={`inline-flex min-h-12 items-center justify-center rounded-xl px-6 py-3 text-base font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 ${palette}`}
    >
      {label ?? "Стати в чергу"}
    </a>
  );
}
