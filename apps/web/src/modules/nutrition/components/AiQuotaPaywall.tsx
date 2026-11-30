/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Paywall для 429 `AI_QUOTA` від плану дня / тижня, рецептів і AI-списку
 * покупок. Фото має власний `PaywallModal` у `PhotoStep`; тут та сама
 * поведінка для решти AI-дій Їжі. Хук запитів не має доступу до дерева
 * рендеру, тож сигнал іде через `aiRequestControl`.
 */
import { useEffect, useState } from "react";

import { messages } from "@shared/i18n/uk";
import { PaywallModal } from "../../../core/billing";
import { subscribeAiQuotaExceeded } from "../lib/aiRequestControl";

const COPY = messages.paywallModal;

export function AiQuotaPaywall() {
  const [open, setOpen] = useState(false);
  useEffect(() => subscribeAiQuotaExceeded(() => setOpen(true)), []);
  // Модалка тягне роутер і знімок доступу: поки вона не потрібна, не монтуємо.
  if (!open) return null;
  return (
    <PaywallModal
      open={open}
      onClose={() => setOpen(false)}
      surface="ai_chat_limit"
      title={COPY.aiPlanTitle}
      description={COPY.aiChatDescriptionUnknownLimit}
    />
  );
}
