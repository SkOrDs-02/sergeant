/**
 * Barrel for `<WhatsNewModal />` (PR-18 у FTUX master tracker §3.3).
 *
 * Аркуш важкий (`Modal`), тож споживачі вантажать `./WhatsNewModal` ліниво і
 * напряму, а звідси беруть лише хук і дані.
 */

export type { WhatsNewModalProps } from "./WhatsNewModal";

export { useWhatsNew } from "./useWhatsNew";
export type { UseWhatsNewOptions, UseWhatsNewResult } from "./useWhatsNew";

export { RELEASES, pickRelease } from "./releases";
export type {
  WhatsNewCta,
  WhatsNewItem,
  WhatsNewItemKind,
  WhatsNewRelease,
} from "./releases";

export {
  readLastSeenId,
  writeLastSeenId,
  WHATS_NEW_LAST_SEEN_KEY,
} from "./storage";
