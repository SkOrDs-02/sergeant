/**
 * @status Active
 * @owner @Skords-01
 */
import { Link } from "react-router-dom";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { LEGAL_PRIVACY_PATH } from "../app/appPaths";
import { useAnalyticsConsentChoice } from "./useAnalyticsConsentChoice";

const copy = messages.privacy.analyticsConsent;

/** Після першого запису. Обидва рішення однаково доступні. */
export default function AnalyticsConsentBanner() {
  const { choose, saving } = useAnalyticsConsentChoice();

  return (
    <section
      aria-labelledby="analytics-consent-title"
      data-testid="analytics-consent-banner"
      className="border-y border-line py-4"
    >
      <h2
        id="analytics-consent-title"
        className="break-words text-style-body font-semibold text-content"
      >
        {copy.title}
      </h2>
      <p className="mt-1 text-style-body text-subtle leading-relaxed">
        {copy.body} {copy.changeLater}
      </p>
      <Link
        to={LEGAL_PRIVACY_PATH}
        className="mt-1 inline-flex min-h-[44px] items-center rounded-md text-style-body text-content underline underline-offset-2 focus-ring"
      >
        {copy.privacyLink}
      </Link>
      <div className="mt-1 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
        <Button
          type="button"
          variant="solid"
          size="md"
          className="min-h-[44px] h-auto min-w-0 px-2 whitespace-normal py-2"
          onClick={() => choose(true)}
          disabled={saving}
        >
          {copy.accept}
        </Button>
        <Button
          type="button"
          variant="solid"
          size="md"
          className="min-h-[44px] h-auto min-w-0 px-2 whitespace-normal py-2"
          onClick={() => choose(false)}
          disabled={saving}
        >
          {copy.decline}
        </Button>
      </div>
    </section>
  );
}
