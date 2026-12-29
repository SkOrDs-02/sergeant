import { ValidationError } from "../../obs/errors.js";
import { ADVICE_BOUNDARY_RULE } from "../../lib/adviceBoundary.js";
import {
  RECORDED_FOOD_RULE,
  recordedKcalFact,
} from "../../lib/recordedFood.js";
import { TRAINING_PRAISE_RULE } from "../../lib/trainingPraise.js";
import {
  DATA_FENCE_RULE,
  PERSONA_RULE,
  VOICE_RULE_JSON,
} from "../chat/toolDefs/systemPrompt.js";
import { wrapAndScanUserContext } from "../chat/toolOutputWrapping.js";
import type { WeeklyDigestRequest } from "../../http/schemas.js";

/**
 * Промпт тижневого дайджесту — рівно той, що йде в прод.
 *
 * AI-CONTEXT: винесено з хендлера, щоб стенд (`scripts/eval/pipelines.finance.ts`)
 * подавав моделі справжній промпт із реальним блоком ДАНІ, а не однорядкову
 * заглушку. Промпт тут динамічний (збирається з тижневих даних), тому
 * експортується білдер, а не константа — стенд подає йому фіксований зразок
 * тижня.
 *
 * Кидає `ValidationError`, коли жодної секції немає — інваріант лишається на
 * місці, лише переїхав разом зі своїм єдиним користувачем.
 */
export function buildWeeklyDigestPrompt(data: WeeklyDigestRequest): {
  system: string;
  user: string;
} {
  const { weekRange, finyk, fizruk, nutrition, routine } = data;
  const sections: string[] = [];

  if (finyk) {
    const budgetLine = finyk.monthlyBudget
      ? `Місячний бюджет: ${finyk.monthlyBudget} грн`
      : "Місячний бюджет: не встановлено";
    const topCats =
      Array.isArray(finyk.topCategories) && finyk.topCategories.length
        ? finyk.topCategories
            .map((c) => `  - ${c.name}: ${c.amount} грн`)
            .join("\n")
        : "  Немає даних";
    sections.push(`[ФІНАНСИ (${weekRange || "тиждень"})]
Витрати: ${finyk.totalSpent ?? 0} грн | Надходження: ${finyk.totalIncome ?? 0} грн
${budgetLine}
Топ категорії витрат:
${topCats}
Операцій: ${finyk.txCount ?? 0}`);
  }

  if (fizruk) {
    const exercises =
      Array.isArray(fizruk.topExercises) && fizruk.topExercises.length
        ? fizruk.topExercises
            .map((e) => `  - ${e.name}: ${e.totalVolume} кг`)
            .join("\n")
        : "  Немає даних";
    sections.push(`[ТРЕНУВАННЯ (${weekRange || "тиждень"})]
Тренувань завершено: ${fizruk.workoutsCount ?? 0}
Загальний обʼєм: ${fizruk.totalVolume ?? 0} кг (контекст, не досягнення)
Топ вправи:
${exercises}`);
  }

  if (nutrition) {
    const calorieDays = nutrition.daysLogged ?? 0;
    const meals = nutrition.daysWithMeals ?? calorieDays;
    sections.push(`[ХАРЧУВАННЯ (${weekRange || "тиждень"})]
Калорії: ${calorieDays > 0 && nutrition.avgKcal != null ? recordedKcalFact(nutrition) : "середнього немає"}
Записані БЖВ у середньому: Б ${nutrition.avgProtein ?? 0}г / Ж ${nutrition.avgFat ?? 0}г / В ${nutrition.avgCarbs ?? 0}г
Днів із записами їжі: ${meals} з 7
Днів для середнього калорій: ${calorieDays}`);
  }

  if (routine) {
    const habitsInfo =
      Array.isArray(routine.habits) && routine.habits.length
        ? routine.habits
            .map(
              (h) =>
                `  - ${h.name}: ${h.completionRate}% (${h.done}/${h.total}, округлено)`,
            )
            .join("\n")
        : "  Немає активних звичок";
    sections.push(`[ЗВИЧКИ (${weekRange || "тиждень"})]
Загальний відсоток: ${routine.overallRate ?? 0}%
Активних звичок: ${routine.habitCount ?? 0}
По звичках:
${habitsInfo}`);
  }

  if (!sections.length) {
    throw new ValidationError("Немає даних для генерації звіту");
  }

  const dataContext = sections.join("\n\n");
  const userPrompt = `Поверни лише JSON для цього тижня. Для відсутніх модулів постав null.
{
  "finyk": {"summary":"Один факт про записи витрат.", "comment":"", "recommendations":[]},
  "fizruk": {"summary":"Скільки тренувань завершено.", "comment":"", "recommendations":[]},
  "nutrition": {"summary":"За скільки днів записано їжу й враховано калорії.", "comment":"", "recommendations":[]},
  "routine": {"summary":"Один факт про позначки.", "comment":"", "recommendations":[]},
  "overallRecommendations":[]
}`;

  const systemPrompt = `${PERSONA_RULE}
Зараз ти складаєш тижневий звіт за даними людини.

${ADVICE_BOUNDARY_RULE}

${TRAINING_PRAISE_RULE}

${RECORDED_FOOD_RULE}

Відповідай ВИКЛЮЧНО валідним JSON: без markdown, без коментарів, без преамбули.
Увесь текст українською. Числа бери з блоку даних.

СТИЛЬ ТЕКСТОВИХ ПОЛІВ (summary, comment, recommendations):
${VOICE_RULE_JSON}

У summary дай один самодостатній факт за тиждень до 160 знаків. У comment
лишай порожній рядок або один додатковий факт до 180 знаків без повтору.
Жодних порад у цих полях. Масив recommendations кожного модуля завжди [].
У overallRecommendations за замовчуванням []. Лише коли дані підказують
конкретну корисну дію, запропонуй одну до 180 знаків. Без загальних побажань,
вигаданих цілей, оцінок і висновків про причини. Відсутність записів не є
приводом для поради. Не перенось фінансові дані в інші модулі.

Фінанси. Немає даних про витрати за решту місяця. Не виводь тижневого ліміту
з місячного бюджету й не оцінюй дотримання бюджету. Нуль надходжень за тиждень
нічого не каже про дохід за місяць. Якщо операцій немає, постав null.
Тренування. У цьому звіті немає даних про відновлення чи розклад. Не оцінюй
відновлення й регулярність. Якщо завершених тренувань немає, скажи лише про журнал.
Їжа. Вкажи у summary дні із записами їжі й дні для середнього калорій.
Якщо середнього немає, не підставляй нуль і не порівнюй із ціллю.
Звички. Бери загальний відсоток із даних. Не перераховуй з округлених значень.
Відсутність позначок виконання нічого не каже про дії людини поза журналом.

${DATA_FENCE_RULE}

ДАНІ:
${wrapAndScanUserContext(dataContext)}`;

  return { system: systemPrompt, user: userPrompt };
}
