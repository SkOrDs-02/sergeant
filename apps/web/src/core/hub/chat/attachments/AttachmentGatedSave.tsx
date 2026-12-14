/**
 * Status: Active
 *
 * «Записати» для запису за платною фічею (тижневий раціон, PR-5): без
 * доступу тап відкриває пейвол замість запису. Окремий компонент, щоб
 * запит статусу підписки йшов лише з карток, яким він потрібен.
 */
import type { ReactNode } from "react";
import type { PaywalledFeatureId } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { useLocale } from "@shared/i18n/useLocale";
import type { messages as ukMessages } from "@shared/i18n/uk";
import { PaywallModal, useFeatureGate } from "../../../billing";

/** Платна фіча, для якої є копія пейвола. */
export type AttachmentGateFeature = PaywalledFeatureId &
  keyof (typeof ukMessages)["paywall"];

interface AttachmentGatedSaveProps {
  feature: AttachmentGateFeature;
  disabled: boolean;
  onSave: () => void;
  children: ReactNode;
}

export function AttachmentGatedSave({
  feature,
  disabled,
  onSave,
  children,
}: AttachmentGatedSaveProps) {
  const gate = useFeatureGate(feature);
  const { messages } = useLocale();
  const copy = messages.paywall[feature];
  return (
    <>
      <Button
        size="sm"
        disabled={disabled}
        onClick={() => {
          if (gate.requireAccess()) onSave();
        }}
      >
        {children}
      </Button>
      {gate.paywallOpen && (
        <PaywallModal
          open
          onClose={gate.closePaywall}
          surface={gate.paywallSurface}
          title={copy.title}
          description={copy.description}
        />
      )}
    </>
  );
}
