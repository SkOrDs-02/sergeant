import { useEffect, useState, type RefObject } from "react";
import { SHEET_FOOTER_INSET_VAR, useBottomInsetVar } from "./useBottomInsetVar";

/** Tailwind `sm`: від цієї ширини діалоги центруються, а не липнуть до низу. */
const CENTERED_QUERY = "(min-width: 640px)";

function readCentered(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia(CENTERED_QUERY).matches;
}

/**
 * Для діалогів на `fixed inset-0 flex items-end sm:items-center`: на телефоні
 * панель притиснута до низу, де стоїть і трей тостів, тож тост лягає на
 * кнопки. Поки діалог відкритий і притиснутий до низу, публікує виміряну
 * смугу панелі в `--sgt-sheet-footer-inset` (ту саму, що й `Sheet`; трей
 * бере її в `max()`). Центрований (`sm:` і ширше) діалог тост унизу не
 * перекриває, тож змінну не ставить.
 */
export function useDialogTrayInset(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
): void {
  const [centered, setCentered] = useState(readCentered);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return;
    const mq = window.matchMedia(CENTERED_QUERY);
    const update = () => setCentered(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useBottomInsetVar(panelRef, SHEET_FOOTER_INSET_VAR, open && !centered);
}
