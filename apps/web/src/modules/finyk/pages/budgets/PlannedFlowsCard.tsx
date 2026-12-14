import { memo } from "react";
import { FlowRow, type FlowItem } from "../overview/FlowRow";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Card } from "@shared/components/ui/Card";
import { messages } from "@shared/i18n/uk";
import { finykUpcomingMessages } from "@shared/i18n/uk.finykUpcoming";

interface PlannedFlowsCardProps {
  plannedFlows: (FlowItem & { id: string })[];
  showBalance: boolean;
  /**
   * Тап по рядку підписки (`sub-<id>`) відкриває шторку дій. Рядки боргів і
   * «мені винні» лишаються неінтерактивними (поза скоупом спеки
   * `finyk-subscription-charge-matching.md`).
   */
  onSelectSubscription?: ((flowId: string) => void) | undefined;
}

/**
 * Список «Найближчі платежі» (до 5 рядків). plannedFlows — вже відфільтрований
 * і відсортований масив, тому компонент просто маппить його.
 *
 * Живе в Плануванні (переїхав з Огляду 2026-09-03): це майбутнє, а не факт.
 * Кнопки «Усі →» більше немає — повний список підписок стоїть одразу під
 * карткою на тій самій сторінці.
 */
const PlannedFlowsCardImpl = function PlannedFlowsCard({
  plannedFlows,
  showBalance,
  onSelectSubscription,
}: PlannedFlowsCardProps) {
  if (plannedFlows.length === 0) return null;

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="px-5 pt-4 pb-2">
        <SectionHeading size="lg" variant="muted">
          {messages.finyk.planning.upcomingTitle}
        </SectionHeading>
      </div>
      <div className="px-5 pb-3">
        {plannedFlows.slice(0, 5).map((f) => (
          <FlowRow
            key={f.id}
            // Валюта картки невідома (`currency === ""`): число без символу
            // читалось би як гривні, тож рядок показує «сума невідома».
            flow={f.currency === "" ? { ...f, amount: null } : f}
            showAmount={showBalance}
            onClick={
              onSelectSubscription && f.id.startsWith("sub-")
                ? () => onSelectSubscription(f.id)
                : undefined
            }
            ariaLabel={finykUpcomingMessages.rowActionsAria.replace(
              "{name}",
              f.title,
            )}
          />
        ))}
      </div>
    </Card>
  );
};

export const PlannedFlowsCard = memo(PlannedFlowsCardImpl);
