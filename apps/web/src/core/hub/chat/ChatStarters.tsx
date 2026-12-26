/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Порожня бесіда: готові питання про записи людини, лише про ввімкнені
 * модулі. Тап одразу надсилає питання; після першого повідомлення
 * `HubChatBody` їх не рендерить.
 */
import { useId, useState } from "react";
import { hubChatStartersMessages as copy } from "@shared/i18n/uk.hubChatStarters";
import { readActiveModules } from "@shared/lib/modules/moduleFacts";

const QUESTIONS: ReadonlyArray<{ text: string; module?: string }> = [
  { text: copy.today },
  { text: copy.money, module: "finyk" },
  { text: copy.dinner, module: "nutrition" },
  { text: copy.weeks },
];

interface ChatStartersProps {
  online: boolean;
  onAsk: (question: string) => void;
}

export function ChatStarters({ online, onAsk }: ChatStartersProps) {
  const titleId = useId();
  const [active] = useState(readActiveModules);
  return (
    <section aria-labelledby={titleId} className="pt-6">
      <h2 id={titleId} className="text-style-title text-text">
        {copy.title}
      </h2>
      <ul className="mt-2 divide-y divide-line border-b border-line">
        {QUESTIONS.filter((q) => !q.module || active.includes(q.module)).map(
          (q) => (
            <li key={q.text}>
              <button
                type="button"
                disabled={!online}
                onClick={() => onAsk(q.text)}
                className="focus-ring min-h-[52px] w-full py-2 text-left text-style-body font-semibold text-text disabled:text-subtle"
              >
                {q.text}
              </button>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
