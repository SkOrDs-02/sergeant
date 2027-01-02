import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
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
import { NavRow } from "@shared/components/ui/NavRow";
import { SettingsGroup, ToggleRow } from "./SettingsPrimitives";
import { SettingsRows } from "./SettingsRows";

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
    <label className="flex min-h-[52px] items-center gap-3 border-b border-line py-2">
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
  // Значення оновлюються з кешу, а редагування чекає готовності запису.
  const { prefs, writable } = useNutritionPrefsSnapshot();
  const [storageErr, setStorageErr] = useState<string>("");

  // Пишемо ЛИШЕ змінене поле: решту `patchNutritionPrefs` бере з актуального
  // кешу в момент виклику, а не зі стану цього компонента.
  const patchPrefs = useCallback(
    (patch: Partial<NutritionPrefs>) => {
      if (!writable) return;
      setStorageErr(patchNutritionPrefs(patch) ? "" : STORAGE_ERR_MSG);
    },
    [writable],
  );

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
      value={prefs.waterGoalMl ? `Вода ${prefs.waterGoalMl} мл` : undefined}
    >
      {storageErr && (
        <div className="rounded-panel border border-danger/40 bg-danger/10 px-3 py-2 text-style-body text-danger-strong">
          {storageErr}
        </div>
      )}

      {!writable && (
        <p className="text-style-body text-subtle leading-snug">
          Налаштування Їжі ще завантажуються.
        </p>
      )}

      <SettingsRows>
        <NumberField
          label="Вода на день"
          suffix="мл"
          value={prefs.waterGoalMl}
          placeholder="2000"
          disabled={!writable}
          onCommit={(v) =>
            patchPrefs({
              waterGoalMl: v != null ? v : defaultNutritionPrefs().waterGoalMl,
            })
          }
        />
        <ToggleRow
          label="Коригувати норму за вагою"
          description="Щотижня уточнює ціль за журналом їжі й вагою. Ручна правка денного плану ставить його на паузу."
          checked={prefs.adaptiveGoalEnabled}
          disabled={!writable}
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
          disabled={!writable}
          onChange={(checked) =>
            patchPrefs({ trainingDayProteinEnabled: checked })
          }
        />
        {/* PR-N3: вибору «активної комори» тут немає, аркуш прийому бере
            продукти з усіх місць зберігання (`useNutritionPantries.ts`). */}
        <NavRow
          title="Комора і місця зберігання"
          caption="Продукти звідси можна додати в прийом їжі одним тапом."
          className="border-b border-line"
          onClick={openPantryManager}
        />
      </SettingsRows>
    </SettingsGroup>
  );
}
