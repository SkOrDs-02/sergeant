import {
  CATEGORY_META,
  isMemoryBankReady,
  readMemoryEntries,
  removeMemoryEntry,
  upsertMemoryFact,
  writeMemoryEntries,
} from "../../../profile/memoryBank";
import { biometricsProfile } from "../profileActions";
import type {
  ChatActionResult,
  ForgetAction,
  MyProfileAction,
  RememberAction,
} from "../types";

// B24: поки шифрований банк не розібрано, `readMemoryEntries` не відображає
// сховище. Інструменти тоді чесно кажуть, що памʼять ще завантажується,
// а не «порожньо» чи «не знайдено», і нічого не пишуть.
const MEMORY_NOT_READY = "Памʼять ще завантажується. Спробуй ще раз за мить.";

export function remember(action: RememberAction): ChatActionResult {
  if (!isMemoryBankReady()) return MEMORY_NOT_READY;
  const { fact, category } = (action as RememberAction).input || {};
  try {
    const prevEntries = readMemoryEntries();
    const result = upsertMemoryFact(
      prevEntries,
      typeof fact === "string" ? fact : "",
      typeof category === "string" ? category : undefined,
    );
    writeMemoryEntries(result.entries);
    const meta = CATEGORY_META[result.entry.category];
    const label = meta?.label ?? result.entry.category;
    const resultStr = `${result.created ? "Запамʼятав" : "Оновив"}: ${result.entry.fact} (${label}, id:${result.entry.id})`;
    const entryId = result.entry.id;
    // Undo:
    // - якщо був created — просто видаляємо факт;
    // - якщо був updated — відновлюємо попередній entry з prevEntries.
    return {
      result: resultStr,
      undo: () => {
        if (!isMemoryBankReady()) return;
        if (result.created) {
          const cur = readMemoryEntries();
          const removed = removeMemoryEntry(cur, entryId);
          if (removed.removed) writeMemoryEntries(removed.entries);
          return;
        }
        const prev = prevEntries.find((e) => e.id === entryId);
        if (!prev) return;
        const cur = readMemoryEntries();
        const next = cur.map((e) => (e.id === entryId ? prev : e));
        writeMemoryEntries(next);
      },
    };
  } catch (error) {
    return error instanceof Error
      ? error.message
      : "Не вдалося зберегти факт у профіль.";
  }
}

export function forget(action: ForgetAction): string {
  const { fact_id } = (action as ForgetAction).input || {};
  const id = (fact_id || "").trim();
  if (!id) return "Потрібен id факту для видалення.";
  if (!isMemoryBankReady()) return MEMORY_NOT_READY;
  const result = removeMemoryEntry(readMemoryEntries(), id);
  // Видалення лише за точним id; текст факту в `fact_id` сюди не влучає.
  // Підказка веде наступний хід моделі до справжнього id (стенд 2026-11-18).
  if (!result.removed)
    return `Факт не знайдено (id:${id}). Візьми id факту з my_profile.`;
  writeMemoryEntries(result.entries);
  return `Забув: ${result.removed.fact}`;
}

export function myProfile(action: MyProfileAction): string {
  const { category } = (action as MyProfileAction).input || {};
  const cat = category?.trim().toLowerCase();
  // Біометрія профілю (зріст, вік, стать, активність) належить до категорії
  // «Здоровʼя»: без згоди на дані про здоровʼя `healthGate` вирізає ці рядки.
  const bio = !cat || cat === "health" ? biometricsProfile() : null;
  const ready = isMemoryBankReady();
  if (!ready && !bio?.anySet) return MEMORY_NOT_READY;
  const profile = ready ? readMemoryEntries() : [];
  const note = bio?.note ? ` ${bio.note}` : "";
  if (profile.length === 0 && !bio?.anySet) {
    return `Профіль памʼяті порожній.${note}`;
  }
  const filtered = cat
    ? profile.filter((entry) => entry.category.toLowerCase() === cat)
    : profile;
  if (filtered.length === 0 && !bio?.anySet) {
    return `У профілі немає записів для категорії "${category}".`;
  }
  const parts = [
    `Профіль користувача (${filtered.length + (bio?.lines.length ?? 0)}):`,
  ];
  for (const entry of filtered) {
    const meta = CATEGORY_META[entry.category];
    parts.push(
      `  - [${meta?.label ?? entry.category}] ${entry.fact} (id:${entry.id})`,
    );
  }
  parts.push(...(bio?.lines ?? []));
  if (bio?.note) parts.push(bio.note);
  if (!ready) parts.push("Памʼять ще завантажується, факти поки не видно.");
  return parts.join("\n");
}
