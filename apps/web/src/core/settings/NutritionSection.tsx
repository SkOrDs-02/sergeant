import { reminderSummary } from "./reminderSummary";
import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import {
  TRAINING_DAY_PROTEIN_FALLBACK_BONUS_G,
  TRAINING_DAY_PROTEIN_G_PER_KG,
  TRAINING_DAY_PROTEIN_MAX_BONUS_G,
  TRAINING_DAY_PROTEIN_MIN_BONUS_G,
} from "@sergeant/nutrition-domain";
import {
  defaultNutritionPrefs,
  patchNutritionPrefs,
  type NutritionPrefs,
} from "../../modules/nutrition/lib/nutritionStorage";
import { useNutritionPrefsSnapshot } from "../../modules/nutrition/hooks/useNutritionPrefsHydration";
import {
  SettingsGroup,
  SettingsSubGroup,
  ToggleRow,
} from "./SettingsPrimitives";

function numberOrNullToInput(v: number | null): string {
  return v == null ? "" : String(Math.round(v));
}

function parseOptionalPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

interface NumberFieldProps {
  label: string;
  suffix: string;
  value: number | null;
  placeholder?: string;
  disabled?: boolean;
  onCommit: (next: number | null) => void;
}

function NumberField({
  label,
  suffix,
  value,
  placeholder,
  disabled = false,
  onCommit,
}: NumberFieldProps) {
  const [draft, setDraft] = useState<string>(() => numberOrNullToInput(value));

  // Keep the input in sync if `value` changes from the outside (e.g. user
  // imports prefs from another device). Avoid clobbering while the user is
  // mid-edit by comparing against the committed number.
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    if (parseOptionalPositiveInt(draft) !== value) {
      setDraft(numberOrNullToInput(value));
    }
  }

  return (
    <label className="flex items-center gap-3 min-h-[44px]">
      <span className="text-style-label text-text flex-1 min-w-0">{label}</span>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="w-24 shrink-0">
          <Input
            size="sm"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            placeholder={placeholder}
            disabled={disabled}
            className="px-2.5 text-right"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => onCommit(parseOptionalPositiveInt(draft))}
          />
        </span>
        <span className="text-style-caption text-muted w-10 text-left">
          {suffix}
        </span>
      </div>
    </label>
  );
}

const STORAGE_ERR_MSG = "Не вдалося зберегти налаштування Їжі.";

export function NutritionSection() {
  // data-04: prefs читаються з кешу живцем (тік), а не один раз у `useState`,
  // а до гідратації (кеш без рядка prefs і початковий pull ще не завершено)
  // контроли заблоковані: запис із дефолтів стер би шаблони страв, ціль і
  // нагадування на всіх пристроях.
  const { prefs, hydrated } = useNutritionPrefsSnapshot();
  const [storageErr, setStorageErr] = useState<string>("");

  // Пишемо ЛИШЕ змінене поле: решту `patchNutritionPrefs` бере з актуального
  // кешу в момент виклику, а не зі стану цього компонента.
  const patchPrefs = useCallback((patch: Partial<NutritionPrefs>) => {
    setStorageErr(patchNutritionPrefs(patch) ? "" : STORAGE_ERR_MSG);
  }, []);

  const navigate = useNavigate();

  const openPantryManager = useCallback(() => {
    // Hub routes the Nutrition module via the module picker; the pantry
    // manager itself is a sheet that opens from within the module. From
    // the settings page we send the user to the Nutrition → Комора tab;
    // they can tap «Керування» once there.
    navigate("/nutrition/pantry");
  }, [navigate]);

  return (
    // V-13 — акцент бейджа вимагає пари `icon` + `module`; чому саме так,
    // розписано у `FinykSection.tsx`.
    <SettingsGroup
      title="Їжа"
      value={reminderSummary(Boolean(prefs.reminderEnabled))}
    >
      {storageErr && (
        <div className="rounded-panel border border-danger/40 bg-danger/10 px-3 py-2 text-style-body text-danger-strong">
          {storageErr}
        </div>
      )}

      {!hydrated && (
        <p className="text-style-body text-subtle leading-snug">
          Налаштування Їжі ще завантажуються.
        </p>
      )}

      <SettingsSubGroup variant="bounded" title="Вода">
        <p className="text-style-body text-subtle leading-snug">
          Для трекера води в Їжі.
        </p>
        <NumberField
          label="Денна норма"
          suffix="мл"
          value={prefs.waterGoalMl}
          placeholder="2000"
          disabled={!hydrated}
          onCommit={(v) =>
            patchPrefs({
              waterGoalMl: v != null ? v : defaultNutritionPrefs().waterGoalMl,
            })
          }
        />
      </SettingsSubGroup>

      <SettingsSubGroup variant="bounded" title="Ціль калорій">
        <ToggleRow
          label="Коригувати норму за вагою"
          description="Щотижня уточнює ціль за журналом їжі й вагою. Ручна правка денного плану ставить його на паузу."
          checked={prefs.adaptiveGoalEnabled}
          disabled={!hydrated}
          onChange={(checked) =>
            patchPrefs({
              adaptiveGoalEnabled: checked,
              adaptiveGoalLastUpdatedAt: null,
            })
          }
        />
        <ToggleRow
          label="Більше білка в день тренування"
          description={`Коли у Фізруку є завершене тренування, ціль білка в цей день вища на ${TRAINING_DAY_PROTEIN_G_PER_KG.toString().replace(".", ",")} г на кг ваги (від ${TRAINING_DAY_PROTEIN_MIN_BONUS_G} до ${TRAINING_DAY_PROTEIN_MAX_BONUS_G} г, без ваги ${TRAINING_DAY_PROTEIN_FALLBACK_BONUS_G} г). Калорії не змінюються.`}
          checked={prefs.trainingDayProteinEnabled}
          disabled={!hydrated}
          onChange={(checked) =>
            patchPrefs({ trainingDayProteinEnabled: checked })
          }
        />
      </SettingsSubGroup>

      <SettingsSubGroup variant="bounded" title="Підстановка з комори">
        {/* PR-N3 (аудит 2026-09-13, хвиля 7 2026-11-18): вибору «активної
            комори» тут немає і бути не має: аркуш прийому бере
            `effectiveItems` з усіх місць (`useNutritionPantries.ts`).
            Модуль називає їх «місця зберігання» (холодильник, морозилка,
            комора), тож «усі комори» читалось би як одне з трьох місць. */}
        <p className="text-style-body text-subtle leading-snug">
          У «Додати прийом їжі» продукти з усіх місць зберігання можна вибрати
          одним тапом.
        </p>
        <p className="text-style-body text-subtle">
          Продукти й місця зберігання редагуються в менеджері комори.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={openPantryManager}
        >
          Відкрити менеджер комори →
        </Button>
      </SettingsSubGroup>
    </SettingsGroup>
  );
}
