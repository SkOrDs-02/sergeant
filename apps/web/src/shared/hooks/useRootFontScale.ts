/**
 * Last validated: 2026-12-27
 * Status: Active
 *
 * У скільки разів шрифт системи більший за стандартні 16 px. Розкладка, яку
 * не розсуває сам CSS (абсолютні підписи, плаваюча кнопка), звіряється з ним.
 */
import { useSyncExternalStore } from "react";

/** Від цього масштабу підпис плаваючої кнопки вже займає всю ширину екрана. */
export const LARGE_TEXT_SCALE = 1.3;

function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class"],
  });
  return () => {
    window.removeEventListener("resize", onChange);
    observer.disconnect();
  };
}

function readScale(): number {
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return px > 0 ? px / 16 : 1;
}

export function useRootFontScale(): number {
  return useSyncExternalStore(subscribe, readScale, () => 1);
}
