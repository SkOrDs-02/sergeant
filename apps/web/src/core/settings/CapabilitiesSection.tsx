/**
 * Last validated: 2026-08-03
 * Status: Active
 *
 * Обʼєднаний блок «Можливості» в Налаштуваннях.
 *
 * До 2026-08-03 це були дві сусідні секції з однаковою семантикою:
 *   - «Загальні» → підгрупа «Знайомство з додатком» з двома кнопками
 *     («Що вміє застосунок» + «Почати знайомство з початку»);
 *   - «Що вміє Сержант» → лаунчер каталогу інструментів чату.
 *
 * Користувач бачив два блоки, які відповідають на одне питання «а що тут
 * взагалі є», і мусив здогадуватись, чим «додаток» відрізняється від
 * «Сержанта». Тепер це один блок із двома явними опціями:
 *   1. Що вміє застосунок → `/capabilities` (розділи застосунку).
 *   2. Що вміє Сержант → `/assistant` (інструменти AI-асистента в чаті).
 * З 2026-12-28 третій рядок «Що нового» відкриває останній випуск: на
 * Головній він зникає після прочитання або за тиждень.
 *
 * «Почати знайомство з початку» прибрано: це був деструктивний за відчуттям
 * ре-онбординг (скидання FTUX-прапорців + редірект на `/welcome`) у блоці,
 * який в іншому лише читає. Скидання даних живе в «Додатково → PWA та офлайн»
 * і «Експорт/імпорт JSON».
 */
import { Suspense, useState } from "react";
import { useNavigate } from "react-router-dom";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";
import { ASSISTANT_PATH, CAPABILITIES_PATH } from "../app/appPaths";
import { lazyImport } from "../lib/lazyImport";
import { ANALYTICS_EVENTS, trackEvent } from "../observability/analytics";
import { RELEASES, writeLastSeenId } from "../whatsNew";
import { SettingsGroup } from "./SettingsPrimitives";

const WhatsNewModal = lazyImport(
  () => import("../whatsNew/WhatsNewModal"),
  "WhatsNewModal",
);

const LATEST_RELEASE = RELEASES[0] ?? null;

interface CapabilityLink {
  id: string;
  label: string;
  description: string;
  href: string;
  testId: string;
}

function CapabilityRow({
  label,
  description,
  testId,
  onClick,
}: Pick<CapabilityLink, "label" | "description" | "testId"> & {
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        data-testid={testId}
        className="flex w-full min-h-[56px] items-center py-3 text-left text-text transition-colors hover:bg-panel focus-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-style-label-lg font-semibold text-text">
            {label}
          </span>
          <span className="mt-1 block text-style-label text-muted">
            {description}
          </span>
        </span>
      </button>
    </li>
  );
}

/** Останній випуск «Що нового», зокрема вже прочитаний або старший за тиждень. */
function WhatsNewRow({
  release,
}: {
  release: NonNullable<typeof LATEST_RELEASE>;
}) {
  const [open, setOpen] = useState(false);
  const { id } = release;
  // Прочитане тут не пропонуємо ще раз на Головній.
  const finish = () => {
    writeLastSeenId(id);
    setOpen(false);
  };
  return (
    <>
      <CapabilityRow
        label={coreMessages.hub.nowPile.whatsNew}
        description={release.title}
        testId="open-whats-new"
        onClick={() => {
          trackEvent(ANALYTICS_EVENTS.WHATS_NEW_OPENED, {
            id,
            source: "settings",
          });
          setOpen(true);
        }}
      />
      {open && (
        <Suspense fallback={null}>
          <WhatsNewModal
            open
            release={release}
            onClose={() => {
              trackEvent(ANALYTICS_EVENTS.WHATS_NEW_DISMISSED, {
                id,
                via: "close",
              });
              finish();
            }}
            onFollow={(href) => {
              trackEvent(ANALYTICS_EVENTS.WHATS_NEW_CTA_CLICKED, { id, href });
              finish();
            }}
          />
        </Suspense>
      )}
    </>
  );
}

const LINKS: readonly CapabilityLink[] = [
  {
    id: "app",
    label: messages.onboarding.tourLaunchLabel,
    description: messages.onboarding.appCapabilitiesHint,
    href: CAPABILITIES_PATH,
    testId: "open-app-capabilities",
  },
  {
    id: "assistant",
    label: messages.sergeant.capabilitiesSectionTitle,
    description: messages.sergeant.capabilitiesSectionBody,
    href: ASSISTANT_PATH,
    testId: "open-assistant-catalogue",
  },
];

export function CapabilitiesSection() {
  const navigate = useNavigate();

  return (
    <SettingsGroup title={messages.onboarding.capabilitiesGroupTitle}>
      <ul className="divide-y divide-line border-y border-line">
        {LINKS.map((link) => (
          <CapabilityRow
            key={link.id}
            {...link}
            onClick={() => navigate(link.href)}
          />
        ))}
        {LATEST_RELEASE && <WhatsNewRow release={LATEST_RELEASE} />}
      </ul>
    </SettingsGroup>
  );
}
