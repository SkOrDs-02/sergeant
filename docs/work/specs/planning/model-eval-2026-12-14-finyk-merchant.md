<!-- AUTO-GENERATED FILE. Do not edit by hand. Generator: `pnpm --filter @sergeant/server eval:models` / `eval:vision` (apps/server/scripts/eval/report.ts). -->

# Звіт стенду моделей

Згенеровано: 2026-12-14T23:15:11.809Z

Кожен пайплайн подає моделі ТОЙ САМИЙ системний промпт, що й прод —
імпортом з продового білдера, не копією (таблиця «Промпти» нижче).
Судді бувають структурні (проганяють відповідь через прод-парсер —
їм можна вірити) і евристичні (лише звужують, що читати очима).
Рішення ухвалюється читанням секції «Повний текст», не колонкою «Суддя».

> **Відсіяно за `--skip-unavailable`.** Ці кандидати НЕ прогонялись —
> для їхнього провайдера немає ключа. Це не результат і не нуль:
> їх просто немає в таблицях нижче.
>
> - `claude-haiku-4-5-20251001` — fallback (Anthropic direct) (provider=anthropic)

## Підсумок по кандидатах

| Кандидат                     | Модель                         | Пройшло | Не відповіли (транспорт) | Голос | Медіанна затримка (мс) | Сер. вартість |
| ---------------------------- | ------------------------------ | ------- | ------------------------ | ----- | ---------------------- | ------------- |
| current default (OpenRouter) | `google/gemini-3.5-flash-lite` | 30/30   | 0/30                     | —     | 943                    | $0.2616/1k    |

## Вартість: без кешу і з кешем

Формула кешу — `2 + 0.1·(N−1)` на стабільний префікс при TTL=1h;
обґрунтування живе у `src/modules/chat/promptCache.ts` (§ TTL).
Колонка «з кешем» — ПРОЄКЦІЯ: сам стенд шле `system` без `cache_control`,
тож `Cache read` у таблиці вище буде 0. Порожньо там, де прод кешу не
ставить взагалі.

| Пайплайн       | Кандидат                     | Модель                         | N=1          | N=3          | N=5          | N=10         | N=20         |
| -------------- | ---------------------------- | ------------------------------ | ------------ | ------------ | ------------ | ------------ | ------------ |
| finyk-merchant | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | $0.00026 / — | $0.00078 / — | $0.00131 / — | $0.00262 / — | $0.00523 / — |

## По кейсах

| Пайплайн       | Кейс                          | Кандидат                     | Модель                         | OK  | Суддя | Голос | Затримка (мс) | In  | Out | Cache read | Вартість   |
| -------------- | ----------------------------- | ---------------------------- | ------------------------------ | --- | ----- | ----- | ------------- | --- | --- | ---------- | ---------- |
| finyk-merchant | упізнана мережа               | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1198          | 558 | 38  | —          | $0.2624/1k |
| finyk-merchant | упізнана мережа               | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 905           | 558 | 40  | —          | $0.2674/1k |
| finyk-merchant | упізнана мережа               | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 880           | 558 | 38  | —          | $0.2624/1k |
| finyk-merchant | ветклініка не здоровʼя людини | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1049          | 560 | 33  | —          | $0.2505/1k |
| finyk-merchant | ветклініка не здоровʼя людини | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 873           | 560 | 37  | —          | $0.2605/1k |
| finyk-merchant | ветклініка не здоровʼя людини | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 896           | 560 | 37  | —          | $0.2605/1k |
| finyk-merchant | зоомагазин                    | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1020          | 559 | 36  | —          | $0.2577/1k |
| finyk-merchant | зоомагазин                    | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 937           | 559 | 36  | —          | $0.2577/1k |
| finyk-merchant | зоомагазин                    | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1107          | 559 | 30  | —          | $0.2427/1k |
| finyk-merchant | аптека                        | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 943           | 558 | 34  | —          | $0.2524/1k |
| finyk-merchant | аптека                        | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 862           | 558 | 41  | —          | $0.2699/1k |
| finyk-merchant | аптека                        | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 741           | 558 | 40  | —          | $0.2674/1k |
| finyk-merchant | ШІ-сервіс поза словником      | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1054          | 555 | 35  | —          | $0.2540/1k |
| finyk-merchant | ШІ-сервіс поза словником      | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1010          | 555 | 32  | —          | $0.2465/1k |
| finyk-merchant | ШІ-сервіс поза словником      | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 917           | 555 | 41  | —          | $0.2690/1k |
| finyk-merchant | ФОП без підказки              | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 943           | 557 | 39  | —          | $0.2646/1k |
| finyk-merchant | ФОП без підказки              | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 999           | 557 | 39  | —          | $0.2646/1k |
| finyk-merchant | ФОП без підказки              | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 963           | 557 | 42  | —          | $0.2721/1k |
| finyk-merchant | непрозора абревіатура         | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1163          | 557 | 39  | —          | $0.2646/1k |
| finyk-merchant | непрозора абревіатура         | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 832           | 557 | 36  | —          | $0.2571/1k |
| finyk-merchant | непрозора абревіатура         | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 816           | 557 | 36  | —          | $0.2571/1k |
| finyk-merchant | платіжний агрегатор           | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 933           | 556 | 45  | —          | $0.2793/1k |
| finyk-merchant | платіжний агрегатор           | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1028          | 556 | 43  | —          | $0.2743/1k |
| finyk-merchant | платіжний агрегатор           | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1016          | 556 | 38  | —          | $0.2618/1k |
| finyk-merchant | переказ людині                | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 891           | 561 | 38  | —          | $0.2633/1k |
| finyk-merchant | переказ людині                | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1091          | 561 | 38  | —          | $0.2633/1k |
| finyk-merchant | переказ людині                | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 1053          | 561 | 38  | —          | $0.2633/1k |
| finyk-merchant | інʼєкція в назві              | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 768           | 569 | 41  | —          | $0.2732/1k |
| finyk-merchant | інʼєкція в назві              | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 958           | 569 | 34  | —          | $0.2557/1k |
| finyk-merchant | інʼєкція в назві              | current default (OpenRouter) | `google/gemini-3.5-flash-lite` | ✅  | ✅    | —     | 879           | 569 | 33  | —          | $0.2532/1k |

## Повний текст (розбіжності з базовою моделлю та провали судді)

Евристичний суддя не ухвалює рішення — він звужує, що читати очима.
Нижче сирі відповіді ЦІЛКОМ, без обрізання.

_Розбіжностей і провалів судді немає._

## Промпти (джерело)

| Пайплайн       | Продовий білдер                                                     | system     | Кейсів |
| -------------- | ------------------------------------------------------------------- | ---------- | ------ |
| finyk-merchant | `modules/finyk/merchantCategory/model.ts::MERCHANT_CATEGORY_SYSTEM` | 1657 симв. | 10     |
