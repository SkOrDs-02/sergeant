/** Status: Active */
import { StrongImportReview } from "../../modules/fizruk/components/StrongImportReview";
import { useExerciseCatalog } from "../../modules/fizruk/hooks/useExerciseCatalog";

/**
 * Імпорт Strong поза Фізруком. Окремий чанк: каталог вправ і розбір CSV
 * не мають їхати разом із налаштуваннями (`ExternalImportRows`).
 */
export function StrongImportEntry({ onClose }: { onClose: () => void }) {
  const { exercises } = useExerciseCatalog();
  return <StrongImportReview open onClose={onClose} exercises={exercises} />;
}
