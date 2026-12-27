import { useNavigate } from "react-router-dom";
import { getActiveModules } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Modal } from "@shared/components/ui/Modal";
import { coreMessages } from "@shared/i18n/uk.core";
import { webKVStore } from "@shared/lib/storage/storage";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import type { WhatsNewItem, WhatsNewRelease } from "./releases";

/**
 * Аркуш одного випуску «Що нового». Лише показ: стан, прочитання й
 * аналітику тримає той, хто відкриває (`useWhatsNew` на Головній,
 * `CapabilitiesSection` у Налаштуваннях).
 */

function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href) || href.startsWith("mailto:");
}

function ItemText({ item }: { item: WhatsNewItem }) {
  return (
    <span className="min-w-0 flex-1">
      {item.area && (
        <span className="block text-style-label text-subtle">{item.area}</span>
      )}
      {item.title && (
        <span className="block text-style-body font-semibold text-text">
          {item.title}
        </span>
      )}
      <span
        className={
          item.title
            ? "mt-0.5 block text-style-label text-muted"
            : "block text-style-body text-text"
        }
      >
        {item.text}
      </span>
    </span>
  );
}

export interface WhatsNewModalProps {
  open: boolean;
  release: WhatsNewRelease | null;
  onClose: () => void;
  /** Людина пішла за посиланням рядка або кнопки випуску. */
  onFollow: (href: string) => void;
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
}

export function WhatsNewModal({
  open,
  release,
  onClose,
  onFollow,
  returnFocusFallback,
}: WhatsNewModalProps) {
  const navigate = useNavigate();

  if (!open || !release) return null;

  const { cta } = release;
  const activeModules = getActiveModules(webKVStore);

  const follow = (href: string) => {
    onFollow(href);
    if (isExternalHref(href)) {
      window.open(href, "_blank", "noopener,noreferrer");
    } else {
      void navigate(href);
    }
  };

  // У вимкнений модуль не ведемо: новина лишається, перехід зникає.
  const hrefOf = ({ href, module }: WhatsNewItem) =>
    module && !activeModules.includes(module) ? undefined : href;

  return (
    <Modal
      open
      onClose={onClose}
      title={coreMessages.hub.nowPile.whatsNew}
      description={formatDayMonth(new Date(release.date))}
      size="lg"
      returnFocusFallback={returnFocusFallback}
      footer={
        cta && (
          <Button
            variant="solid"
            className="w-full"
            onClick={() => follow(cta.href)}
          >
            {cta.label}
          </Button>
        )
      }
    >
      <ul className="divide-y divide-line">
        {release.items.map((item) => {
          const href = hrefOf(item);
          return (
            <li key={item.text}>
              {href ? (
                <button
                  type="button"
                  onClick={() => follow(href)}
                  className="focus-ring flex min-h-[52px] w-full items-center gap-3 py-3 text-left"
                >
                  <ItemText item={item} />
                  <Icon
                    name="chevron-right"
                    size="sm"
                    aria-hidden
                    className="shrink-0 text-muted"
                  />
                </button>
              ) : (
                <div className="flex py-3">
                  <ItemText item={item} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
