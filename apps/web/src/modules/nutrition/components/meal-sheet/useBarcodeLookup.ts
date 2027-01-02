/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { isApiError } from "@shared/api";
import { useToastOptional } from "@shared/hooks/useToast";
import {
  bindBarcodeToFood,
  bindBarcodeToFoodIfFree,
  lookupFoodByBarcode,
  type FoodProduct,
} from "../../lib/foodDb/foodDb";
import { useBarcodeProductLookup } from "../../hooks/useBarcodeProduct";
import { isShareableBarcode, shareFood } from "../../lib/sharedProducts";
import {
  kcalToFieldString,
  macroToFieldString,
  type MealFormState,
} from "./mealFormUtils";
import type { PickedFood } from "./FoodPickerSection";

export interface UseBarcodeLookupParams {
  open: boolean;
  pickedFood: PickedFood | null;
  setPickedFood: Dispatch<SetStateAction<PickedFood | null>>;
  setPickedGrams: Dispatch<SetStateAction<string>>;
  setForm: Dispatch<SetStateAction<MealFormState>>;
  /**
   * Спільна база відхилила внесок (422) чи не відповіла: текст для людини
   * і повтор тієї самої спроби.
   */
  onShareFailed?: (message: string, retry: () => void) => void;
}

/**
 * Розрізняє "продукту немає" (404 → `null`, справжній all-miss) від
 * "джерела не відповіли" (503 — `useBarcodeProduct.ts` AI-DANGER). Обидва
 * раніше зливались в один текстовий `barcodeStatus` рядок — аудит nutrition
 * E-6.
 */
export interface BarcodeLookupNotice {
  kind: "not-found" | "unavailable" | "partial";
  code: string;
  /** Лише `partial`: назва й бренд, знайдені без КБЖВ, для кроку «з упаковки». */
  name?: string;
  brand?: string;
}

export interface UseBarcodeLookupResult {
  barcode: string;
  setBarcode: Dispatch<SetStateAction<string>>;
  barcodeStatus: string;
  setBarcodeStatus: Dispatch<SetStateAction<string>>;
  barcodeNotice: BarcodeLookupNotice | null;
  setBarcodeNotice: Dispatch<SetStateAction<BarcodeLookupNotice | null>>;
  scannerOpen: boolean;
  setScannerOpen: Dispatch<SetStateAction<boolean>>;
  handleBarcodeLookup: (code: string) => Promise<void>;
  handleBarcodeBind: (code: string) => Promise<void>;
  /**
   * Замикає цикл «скан → не знайдено → додано» (канон §6): штрихкод, що
   * в цьому аркуші дав 404, привʼязується до продукту, який людина тут же
   * створила з етикетки, і лише до нього. Викликається в мить збереження
   * запису.
   */
  bindMissedBarcode: (food: PickedFood | null) => void;
  /**
   * Код, що привʼяжеться до цього СВОГО продукту з пошуку під час збереження
   * (рядок-підтвердження на кроці «fill», OD-27 Х-5); `null` — рядка немає.
   */
  pendingBarcodeBind: (food: PickedFood | null) => string | null;
  /** «Скасувати» в рядку: цей код до цього продукту не привʼязувати. */
  declineBarcodeBind: (food: PickedFood | null) => void;
  /** Код без збігу в цьому аркуші: ним можна поділитися з кроку «На 100 г». */
  shareableBarcode: string | null;
}

/**
 * Однозначний випадок привʼязки: продукт створено з етикетки в цьому ж
 * аркуші після промаху (`unsaved`, ляже в базу разом із записом). Хибну
 * привʼязку в UI не скасувати, тож наявний свій продукт із пошуку не
 * привʼязується: людина могла кинути скан і записати щось інше (як це
 * підтверджувати — рішення власника, канон §6). Базовий продукт (`gen_…`,
 * `origin: "seed"`), зовнішній хіт і картка зі скану — тим паче ні.
 */
function isCreatedFromLabel(food: PickedFood | null): food is PickedFood {
  if (!food || food.id == null || String(food.id) === "") return false;
  return food.unsaved === true;
}

/**
 * Свій продукт із локальної бази, уже збережений (OD-27 Х-5, рішення
 * власника 2026-11-18): привʼязка лише після рядка-підтвердження зі
 * «Скасувати». Штрихкод власний тримає лише такий продукт: базовий
 * (`gen_…`, `origin: "seed"`) не привʼязується ніколи (канон §6), а
 * зовнішній хіт і картка зі скану в локальній базі не лежать.
 */
function isOwnSavedFood(food: PickedFood | null): food is PickedFood {
  if (!food || food.id == null || food.unsaved === true) return false;
  const id = String(food.id);
  return id !== "" && food.origin === "user" && !id.startsWith("gen_");
}

export function useBarcodeLookup({
  open,
  pickedFood,
  setPickedFood,
  setPickedGrams,
  setForm,
  onShareFailed,
}: UseBarcodeLookupParams): UseBarcodeLookupResult {
  const toast = useToastOptional();
  const [barcode, setBarcode] = useState("");
  const [barcodeStatus, setBarcodeStatus] = useState("");
  const [barcodeNotice, setBarcodeNotice] =
    useState<BarcodeLookupNotice | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  // Код, який не знайшовся ніде (404). Не `barcodeNotice`: картку «не
  // знайдено» прибирає вже перехід на «Ввести вручну». Чинний, лише поки
  // він і є поточний `barcode`: нове відкриття аркуша скидає `barcode` у
  // "", і промах минулого відкриття ні до чого не привʼяжеться.
  const [missedBarcode, setMissedBarcode] = useState<string | null>(null);
  // `код|продукт`, для якого людина натиснула «Скасувати» в рядку привʼязки.
  const [declinedBind, setDeclinedBind] = useState<string | null>(null);
  const lookupProduct = useBarcodeProductLookup();
  // Два скани поспіль: відповідь першого, що приїхала пізніше, не має
  // перезаписати вибір другого.
  const lookupSeq = useRef(0);
  useLayoutEffect(() => {
    if (!open) return;
    return () => {
      // Закриття завершує цей сеанс, навіть якщо аркуш лишається змонтованим.
      lookupSeq.current += 1;
    };
  }, [open]);

  const handleBarcodeLookup = useCallback(
    async (codeRaw: string) => {
      const code = String(codeRaw || "").trim();
      if (!open || !code) return;
      const seq = ++lookupSeq.current;
      setBarcodeStatus("Шукаю…");
      setBarcodeNotice(null);
      setMissedBarcode(null);
      setDeclinedBind(null);

      const localFound = await lookupFoodByBarcode(code);
      if (seq !== lookupSeq.current) return;
      if (localFound) {
        setBarcodeStatus("Знайдено");
        setPickedFood(localFound);
        setPickedGrams(String(Math.round(localFound.defaultGrams || 100)));
        return;
      }

      let p;
      try {
        p = await lookupProduct(code);
        if (seq !== lookupSeq.current) return;
      } catch (err) {
        if (seq !== lookupSeq.current) return;
        if (isApiError(err) && err.isOffline) {
          setBarcodeStatus(
            "Немає підключення. Перевір інтернет і спробуй знову.",
          );
          return;
        }
        // AI-DANGER: 503 = "усі три upstream-и каскаду не відповіли" (аудит
        // nutrition G5/E-6), не "продукту немає". Тримай цю гілку ПЕРЕД
        // загальним `kind === "http"` — інакше вона зіллється назад у той
        // самий текст, що й 404, і E-6 повернеться.
        if (isApiError(err) && err.status === 503) {
          setBarcodeStatus("");
          setBarcodeNotice({ kind: "unavailable", code });
          return;
        }
        if (isApiError(err) && err.kind === "http") {
          setBarcodeStatus(
            err.serverMessage || "Помилка пошуку. Спробуй пізніше.",
          );
          return;
        }
        setBarcodeStatus(
          "Помилка пошуку. Перевір зʼєднання і спробуй пізніше.",
        );
        return;
      }

      if (!p) {
        setBarcodeStatus("");
        setBarcodeNotice({ kind: "not-found", code });
        setMissedBarcode(code);
        return;
      }
      if (!p.name) {
        setBarcodeStatus("Продукт знайдено, але дані неповні. Введи вручну.");
        return;
      }

      // Назва є, КБЖВ немає (UPCitemdb): нулі в `per100` записали б продукт
      // як 0 ккал. Не прив'язуємо картку, а ведемо на крок «з упаковки» з
      // підставленою назвою; штрихкод привʼяжеться до створеного продукту
      // (`missedBarcode`, як при 404).
      if (p.partial || p.kcal_100g == null) {
        setBarcodeStatus("");
        setBarcodeNotice({
          kind: "partial",
          code,
          name: p.name,
          ...(p.brand ? { brand: p.brand } : {}),
        });
        setMissedBarcode(code);
        return;
      }

      const grams = p.servingGrams || 100;
      const gramsStr = String(Math.round(grams));
      const factor = grams / 100;
      const fakeFood: FoodProduct = {
        id: `barcode_${code}`,
        name: p.name,
        brand: p.brand || "",
        norm: "",
        defaultGrams: grams,
        per100: {
          kcal: p.kcal_100g || 0,
          protein_g: p.protein_100g || 0,
          fat_g: p.fat_100g || 0,
          carbs_g: p.carbs_100g || 0,
        },
        portions: [],
        updatedAt: Date.now(),
      };
      // Нутрієнти йдуть повз `fakeFood` навмисно: той типізований як
      // `FoodProduct` і саме в такому вигляді лягає в локальну базу їжі
      // (`bindBarcodeToFood` нижче). Поле там означало б міграцію
      // сховища; тут воно потрібне лише картці на час аркуша.
      setPickedFood({
        ...fakeFood,
        ...(p.nutrients ? { nutrients: p.nutrients } : {}),
        ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}),
        // Підпис джерела на картці («· Спільна база», «· zakaz.ua»).
        ...(p.source ? { source: p.source } : {}),
      });
      setPickedGrams(gramsStr);
      setForm((s) => ({
        ...s,
        name: [p?.name, p?.brand].filter(Boolean).join(" ").trim() || s.name,
        kcal:
          p?.kcal_100g != null
            ? kcalToFieldString(p.kcal_100g * factor)
            : s.kcal,
        protein_g:
          p?.protein_100g != null
            ? macroToFieldString(p.protein_100g * factor)
            : s.protein_g,
        fat_g:
          p?.fat_100g != null
            ? macroToFieldString(p.fat_100g * factor)
            : s.fat_g,
        carbs_g:
          p?.carbs_100g != null
            ? macroToFieldString(p.carbs_100g * factor)
            : s.carbs_g,
        err: "",
      }));
      setBarcodeStatus(
        `Знайдено: ${[p.name, p.brand].filter(Boolean).join(" · ")}`,
      );
    },
    [open, lookupProduct, setPickedFood, setPickedGrams, setForm],
  );

  const handleBarcodeBind = useCallback(
    async (codeRaw: string) => {
      const code = String(codeRaw || "").trim();
      if (!/^\d{8,14}$/.test(code)) {
        setBarcodeStatus("Некоректний штрихкод (очікую 8–14 цифр).");
        return;
      }
      if (!pickedFood?.id) {
        setBarcodeStatus(
          "Спочатку обери продукт (або збережи поточний як продукт).",
        );
        return;
      }
      const ok = await bindBarcodeToFood(code, String(pickedFood.id));
      setBarcodeStatus(ok ? "Привʼязано" : "Не вдалося привʼязати");
    },
    [pickedFood],
  );

  const pendingBarcodeBind = useCallback(
    (food: PickedFood | null) => {
      if (!missedBarcode || missedBarcode !== barcode) return null;
      if (!isOwnSavedFood(food)) return null;
      return declinedBind === `${missedBarcode}|${String(food.id)}`
        ? null
        : missedBarcode;
    },
    [missedBarcode, barcode, declinedBind],
  );

  const declineBarcodeBind = useCallback(
    (food: PickedFood | null) => {
      if (missedBarcode && food?.id != null)
        setDeclinedBind(`${missedBarcode}|${String(food.id)}`);
    },
    [missedBarcode],
  );

  const bindMissedBarcode = useCallback(
    (food: PickedFood | null) => {
      if (!missedBarcode || missedBarcode !== barcode) return;
      // Привʼязка лише на цьому пристрої — приватний внесок (модель
      // Cronometer, дослідження 2026-07-25): у спільний каталог не їде.
      const id = String(food?.id ?? "");
      if (isCreatedFromLabel(food)) {
        void bindBarcodeToFood(missedBarcode, id);
        // Галочка «Поділитися з усіма» (spec Р2): продукт, створений тут же
        // після промаху, їде і в спільну базу. Локальна привʼязка вище від
        // відповіді сервера не залежить.
        if (food.sharedBarcode === missedBarcode && food.name && food.per100) {
          const code = missedBarcode;
          const payload = {
            name: food.name,
            brand: food.brand ?? "",
            per100: {
              kcal: food.per100.kcal ?? 0,
              protein_g: food.per100.protein_g ?? 0,
              fat_g: food.per100.fat_g ?? 0,
              carbs_g: food.per100.carbs_g ?? 0,
            },
          };
          const attempt = (): void => {
            void shareFood(code, payload).then((r) => {
              if (r.ok) return;
              if (onShareFailed) onShareFailed(r.message, attempt);
              else
                toast?.error(r.message, undefined, {
                  label: "Повторити",
                  onClick: attempt,
                });
            });
          };
          attempt();
        }
      } else if (pendingBarcodeBind(food) !== null) {
        // Свій продукт: код, зайнятий іншим продуктом, не перезаписуємо.
        void bindBarcodeToFoodIfFree(missedBarcode, id);
      } else {
        return;
      }
      setMissedBarcode(null);
    },
    [missedBarcode, barcode, pendingBarcodeBind, onShareFailed, toast],
  );

  return {
    barcode,
    setBarcode,
    barcodeStatus,
    setBarcodeStatus,
    barcodeNotice,
    setBarcodeNotice,
    scannerOpen,
    setScannerOpen,
    handleBarcodeLookup,
    handleBarcodeBind,
    bindMissedBarcode,
    pendingBarcodeBind,
    declineBarcodeBind,
    shareableBarcode:
      missedBarcode &&
      missedBarcode === barcode &&
      isShareableBarcode(missedBarcode)
        ? missedBarcode
        : null,
  };
}
