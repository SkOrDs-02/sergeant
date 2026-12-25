// Duration per story slide in ms. Slightly longer than Instagram's ~5s because
// we're showing denser numeric content, not photos.
export const SLIDE_MS = 6500;

// Minimum vertical drag (px) required to trigger close-on-swipe-down.
export const SWIPE_CLOSE_THRESHOLD = 80;

// Press-and-hold threshold (ms): shorter than this counts as a tap, longer
// than this promotes the gesture to a pause.
export const HOLD_THRESHOLD_MS = 180;

// Max visual translate when dragging down; past this we plateau so the
// overlay never detaches from the finger.
export const MAX_DRAG_TRANSLATE = 260;

// Рівна заливка слайда кольором модуля, вступ і підсумок нейтральні
// (градієнтів у вебі немає: brandbook § Градієнти). Тир -900 тримає ≥4,5:1
// для `text-white/70` і для `text-white/85` на `bg-white/15` в обох темах.
export const SLIDE_BG = {
  intro: "bg-brand-800",
  finyk: "bg-teal-900",
  fizruk: "bg-cyan-900",
  nutrition: "bg-lime-900",
  routine: "bg-rose-900",
  overall: "bg-brand-800",
} as const;
