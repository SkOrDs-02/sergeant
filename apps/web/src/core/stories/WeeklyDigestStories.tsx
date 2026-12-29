/** Статус — Active. */
import { useCallback, useMemo, useRef, useState, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import type { Slide } from "./types";
import { buildSlides } from "./buildSlides";
import { SLIDE_MS } from "./constants";
import { renderSlide } from "./components/slides";
import { StoriesProgressHeader } from "./components/StoriesProgressHeader";
import { useBodyScrollLock } from "@shared/hooks/useBodyScrollLock";
import { useStoriesAutoplay } from "./hooks/useStoriesAutoplay";
import { useStoriesKeyboard } from "./hooks/useStoriesKeyboard";
import { useStoriesNavigation } from "./hooks/useStoriesNavigation";
import { useStoriesPause } from "./hooks/useStoriesPause";
import { useStoryGestures } from "./hooks/useStoryGestures";
import { messages } from "@shared/i18n/uk";

import { useDialogFocusTrap } from "@shared/hooks/useDialogFocusTrap";
import { cn } from "@shared/lib/ui/cn";
import "./digest.css";

interface Props {
  digest: Record<string, unknown> | null;
  weekKey: string;
  weekRange?: string | undefined;
  onDiscuss?: () => void;
  preparedSlides?: Slide[];
  onClose?: (() => void) | undefined;
}

export function WeeklyDigestStories({
  digest,
  weekKey,
  weekRange,
  onClose,
  onDiscuss,
  preparedSlides,
}: Props) {
  const slides = useMemo(
    () => preparedSlides ?? buildSlides(digest, weekKey, weekRange),
    [digest, weekKey, weekRange, preparedSlides],
  );

  const handleClose = useCallback(() => onClose?.(), [onClose]);

  const nav = useStoriesNavigation({
    total: slides.length,
    onExhausted: handleClose,
  });

  const pause = useStoriesPause();
  // Пауза для читання стосується лише відкритого слайда. Ручна діє до скасування.
  const [reading, setReading] = useState(false);
  const paused = reading || pause.isPaused;
  const togglePause = () => {
    if (reading) setReading(false);
    if (!reading || pause.reason === "explicit") pause.toggleExplicit();
  };

  useStoriesAutoplay({
    key: nav.index,
    durationMs: SLIDE_MS,
    paused: paused,
    onAdvance: nav.next,
  });

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [scrollable, setScrollable] = useState(false);
  const gestures = useStoryGestures({
    disabled: scrollable,
    targetRef: surfaceRef,
    onTap: (zone) => (zone === "prev" ? nav.prev() : nav.next()),
    onHoldStart: () => pause.setHold(true),
    onHoldEnd: () => pause.setHold(false),
    onDragStart: () => pause.setDragging(true),
    onDragEnd: () => pause.setDragging(false),
    onSwipeDown: handleClose,
  });

  useStoriesKeyboard({
    onNext: nav.next,
    onPrev: nav.prev,
    onClose: handleClose,
    onToggleExplicitPause: togglePause,
  });

  useBodyScrollLock();
  const dialog = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(true, dialog, {
    inertBackground: true,
    onEscape: handleClose,
  });
  const reader = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = reader.current;
    if (!el) return;
    el.scrollTop = 0;
    let overflow: boolean | undefined;
    const measure = () => {
      const next = el.scrollHeight > el.clientHeight + 1;
      if (next !== overflow) setReading(next);
      overflow = next;
      setScrollable(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [nav.index, slides]);

  if (!slides.length) return null;
  if (typeof document === "undefined") return null;

  const slide = slides[nav.index];
  if (!slide) return null;

  // Portal to <body> so the modal escapes every ancestor stacking context.
  // Without this, the `` animation on the hub root (which keeps
  // `transform: translateY(0)` via `animation-fill-mode: both`) and the
  // `overflow-hidden` + shadow wrapper on `WeeklyDigestCard` both promote
  // themselves to independent stacking contexts — and the primary FAB
  // (story chrome, z-40) ends up painted above this overlay
  // (z-[600]) because the 600 is scoped to a context whose parent
  // z-index is lower than the FAB's. Rendering into `document.body`
  // short-circuits all of that and makes z-index globally meaningful again.
  const overlay = (
    <div
      ref={dialog}
      className="fixed inset-0 z-600 select-none"
      role="dialog"
      aria-modal="true"
      aria-label={messages.hub.weeklyDigestTitle}
    >
      <div className="absolute inset-0 bg-black/90" />
      <div
        ref={surfaceRef}
        className={cn(
          "digest-stage absolute inset-0 transition-[transform,opacity] duration-fast ease-standard text-white",
          slide.bg,
        )}
        data-paused={paused}
        data-kind={slide.kind}
      >
        <StoriesProgressHeader
          slides={slides}
          currentIndex={nav.index}
          durationMs={SLIDE_MS}
          paused={paused}
          activeLabel={slide.label}
          weekRange={weekRange}
          onClose={handleClose}
        />
        <div
          data-autofocus=""
          ref={reader}
          className={cn(
            "digest-reader",
            scrollable ? "touch-pan-y" : "touch-none",
          )}
          role="region"
          aria-label={slide.label}
          // Прокручувана область має бути доступна з клавіатури при збільшенні тексту.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={scrollable ? 0 : -1}
          {...(scrollable ? {} : gestures)}
        >
          {renderSlide(slide)}
        </div>
        <div data-story-ui>
          {onDiscuss && nav.index === slides.length - 1 && (
            <button
              type="button"
              className="block mx-auto min-h-[44px] px-4 py-2 text-style-label font-semibold text-white focus-ring"
              onClick={onDiscuss}
            >
              {messages.sergeant.weeklyDigestDiscuss}
            </button>
          )}
          <div className="digest-controls">
            <button type="button" disabled={nav.index === 0} onClick={nav.prev}>
              {messages.hub.digestBack}
            </button>
            <button type="button" onClick={togglePause}>
              {paused ? messages.hub.digestResume : messages.hub.digestPause}
            </button>
            <button type="button" onClick={nav.next}>
              {nav.index === slides.length - 1
                ? messages.hub.digestDone
                : messages.hub.digestNext}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
