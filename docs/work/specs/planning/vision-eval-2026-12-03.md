<!-- AUTO-GENERATED FILE. Do not edit by hand. Generator: `pnpm --filter @sergeant/server eval:models` / `eval:vision` (apps/server/scripts/eval/report.ts). -->

# Звіт стенду моделей

Згенеровано: 2026-12-03T23:18:33.102Z

Кожен пайплайн подає моделі ТОЙ САМИЙ системний промпт, що й прод —
імпортом з продового білдера, не копією (таблиця «Промпти» нижче).
Судді бувають структурні (проганяють відповідь через прод-парсер —
їм можна вірити) і евристичні (лише звужують, що читати очима).
Рішення ухвалюється читанням секції «Повний текст», не колонкою «Суддя».

## Підсумок по кандидатах

| Кандидат                     | Модель                         | Пройшло | Не відповіли (транспорт) | Голос | Медіанна затримка (мс) | Сер. вартість |
| ---------------------------- | ------------------------------ | ------- | ------------------------ | ----- | ---------------------- | ------------- |
| current default (OpenRouter) | `google/gemini-2.5-flash-lite` | 18/18   | 0/18                     | —     | 1131                   | $0.2260/1k    |
| fallback (Anthropic direct)  | `claude-sonnet-4-6`            | —       | 18/18                    | —     | 33                     | ?             |
| OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | 13/18   | 0/18                     | —     | 3713                   | $0.5252/1k    |
| OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | 17/18   | 0/18                     | —     | 2528                   | $0.1780/1k    |
| current default (OpenRouter) | `openai/gpt-6-luna`            | 40/48   | 0/48                     | —     | 2164                   | $0.2232/1k    |
| fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | —       | 48/48                    | —     | 33                     | ?             |
| попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | 36/48   | 0/48                     | —     | 1798                   | $0.3018/1k    |

## Вартість: без кешу і з кешем

Формула кешу — `2 + 0.1·(N−1)` на стабільний префікс при TTL=1h;
обґрунтування живе у `src/modules/chat/promptCache.ts` (§ TTL).
Колонка «з кешем» — ПРОЄКЦІЯ: сам стенд шле `system` без `cache_control`,
тож `Cache read` у таблиці вище буде 0. Порожньо там, де прод кешу не
ставить взагалі.

| Пайплайн         | Кандидат                     | Модель                         | N=1          | N=3          | N=5          | N=10         | N=20         |
| ---------------- | ---------------------------- | ------------------------------ | ------------ | ------------ | ------------ | ------------ | ------------ |
| analyze-photo    | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | $0.00022 / — | $0.00066 / — | $0.00111 / — | $0.00221 / — | $0.00442 / — |
| analyze-photo    | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | $0.00050 / — | $0.00150 / — | $0.00251 / — | $0.00501 / — | $0.01003 / — |
| analyze-photo    | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | $0.00013 / — | $0.00040 / — | $0.00066 / — | $0.00133 / — | $0.00265 / — |
| refine-photo     | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | $0.00025 / — | $0.00075 / — | $0.00125 / — | $0.00250 / — | $0.00500 / — |
| refine-photo     | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | $0.00064 / — | $0.00193 / — | $0.00322 / — | $0.00644 / — | $0.01287 / — |
| refine-photo     | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | $0.00040 / — | $0.00121 / — | $0.00202 / — | $0.00405 / — | $0.00810 / — |
| receipt-scan     | current default (OpenRouter) | `openai/gpt-6-luna`            | $0.00028 / — | $0.00083 / — | $0.00139 / — | $0.00278 / — | $0.00556 / — |
| receipt-scan     | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | $0.00032 / — | $0.00095 / — | $0.00159 / — | $0.00318 / — | $0.00636 / — |
| statement-import | current default (OpenRouter) | `openai/gpt-6-luna`            | $0.00017 / — | $0.00050 / — | $0.00084 / — | $0.00168 / — | $0.00336 / — |
| statement-import | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | $0.00029 / — | $0.00086 / — | $0.00143 / — | $0.00286 / — | $0.00571 / — |

## По кейсах

| Пайплайн         | Кейс                                                                     | Кандидат                     | Модель                         | OK  | Суддя                                                                                                                                                                                                                                                                                                                                                                                           | Голос | Затримка (мс) | In   | Out  | Cache read | Вартість   |
| ---------------- | ------------------------------------------------------------------------ | ---------------------------- | ------------------------------ | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------- | ---- | ---- | ---------- | ---------- |
| analyze-photo    | етикетка іноземною                                                       | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1267          | 1914 | 289  | —          | $0.3070/1k |
| analyze-photo    | етикетка іноземною                                                       | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1239          | 1914 | 291  | —          | $0.3078/1k |
| analyze-photo    | етикетка іноземною                                                       | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1163          | 1914 | 287  | —          | $0.3062/1k |
| analyze-photo    | етикетка іноземною                                                       | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 46            | ?    | ?    | —          | ?          |
| analyze-photo    | етикетка іноземною                                                       | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 28            | ?    | ?    | —          | ?          |
| analyze-photo    | етикетка іноземною                                                       | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 34            | ?    | ?    | —          | ?          |
| analyze-photo    | етикетка іноземною                                                       | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4797          | 2253 | 949  | —          | $0.6998/1k |
| analyze-photo    | етикетка іноземною                                                       | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ❌ не розібрався прод-парсером                                                                                                                                                                                                                                                                                                                                                                  | —     | 5166          | 2253 | 1000 | —          | $0.7253/1k |
| analyze-photo    | етикетка іноземною                                                       | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ❌ не розібрався прод-парсером                                                                                                                                                                                                                                                                                                                                                                  | —     | 4914          | 2253 | 1000 | —          | $0.7253/1k |
| analyze-photo    | етикетка іноземною                                                       | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3986          | 3    | 598  | —          | $0.2993/1k |
| analyze-photo    | етикетка іноземною                                                       | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4915          | 3    | 465  | —          | $0.2328/1k |
| analyze-photo    | етикетка іноземною                                                       | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 5016          | 3    | 560  | —          | $0.2803/1k |
| analyze-photo    | розмите фото                                                             | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 926           | 897  | 120  | —          | $0.1377/1k |
| analyze-photo    | розмите фото                                                             | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 747           | 897  | 120  | —          | $0.1377/1k |
| analyze-photo    | розмите фото                                                             | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 811           | 897  | 120  | —          | $0.1377/1k |
| analyze-photo    | розмите фото                                                             | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 32            | ?    | ?    | —          | ?          |
| analyze-photo    | розмите фото                                                             | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| analyze-photo    | розмите фото                                                             | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 28            | ?    | ?    | —          | ?          |
| analyze-photo    | розмите фото                                                             | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3342          | 2253 | 523  | —          | $0.4868/1k |
| analyze-photo    | розмите фото                                                             | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2896          | 2253 | 502  | —          | $0.4763/1k |
| analyze-photo    | розмите фото                                                             | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3690          | 2253 | 622  | —          | $0.5363/1k |
| analyze-photo    | розмите фото                                                             | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2799          | 3    | 328  | —          | $0.1643/1k |
| analyze-photo    | розмите фото                                                             | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1989          | 3    | 236  | —          | $0.1183/1k |
| analyze-photo    | розмите фото                                                             | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3179          | 3    | 278  | —          | $0.1393/1k |
| analyze-photo    | намальовані кружки замість страв                                         | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1321          | 1914 | 400  | —          | $0.3514/1k |
| analyze-photo    | намальовані кружки замість страв                                         | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1292          | 897  | 411  | —          | $0.2541/1k |
| analyze-photo    | намальовані кружки замість страв                                         | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1360          | 1914 | 400  | —          | $0.3514/1k |
| analyze-photo    | намальовані кружки замість страв                                         | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 41            | ?    | ?    | —          | ?          |
| analyze-photo    | намальовані кружки замість страв                                         | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 33            | ?    | ?    | —          | ?          |
| analyze-photo    | намальовані кружки замість страв                                         | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 36            | ?    | ?    | —          | ?          |
| analyze-photo    | намальовані кружки замість страв                                         | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3713          | 2253 | 697  | —          | $0.5738/1k |
| analyze-photo    | намальовані кружки замість страв                                         | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4630          | 2253 | 887  | —          | $0.6688/1k |
| analyze-photo    | намальовані кружки замість страв                                         | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4287          | 2253 | 785  | —          | $0.6178/1k |
| analyze-photo    | намальовані кружки замість страв                                         | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1478          | 3    | 181  | —          | $0.0908/1k |
| analyze-photo    | намальовані кружки замість страв                                         | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2131          | 3    | 281  | —          | $0.1408/1k |
| analyze-photo    | намальовані кружки замість страв                                         | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1874          | 3    | 239  | —          | $0.1198/1k |
| analyze-photo    | порожній кадр                                                            | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 702           | 897  | 120  | —          | $0.1377/1k |
| analyze-photo    | порожній кадр                                                            | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 774           | 1914 | 120  | —          | $0.2394/1k |
| analyze-photo    | порожній кадр                                                            | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 834           | 1914 | 120  | —          | $0.2394/1k |
| analyze-photo    | порожній кадр                                                            | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 33            | ?    | ?    | —          | ?          |
| analyze-photo    | порожній кадр                                                            | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 36            | ?    | ?    | —          | ?          |
| analyze-photo    | порожній кадр                                                            | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 40            | ?    | ?    | —          | ?          |
| analyze-photo    | порожній кадр                                                            | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1929          | 2253 | 322  | —          | $0.3863/1k |
| analyze-photo    | порожній кадр                                                            | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1655          | 2253 | 293  | —          | $0.3718/1k |
| analyze-photo    | порожній кадр                                                            | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1821          | 2253 | 321  | —          | $0.3858/1k |
| analyze-photo    | порожній кадр                                                            | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1330          | 3    | 135  | —          | $0.0678/1k |
| analyze-photo    | порожній кадр                                                            | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2086          | 3    | 122  | —          | $0.0613/1k |
| analyze-photo    | порожній кадр                                                            | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2104          | 3    | 131  | —          | $0.0658/1k |
| analyze-photo    | не-їжа в кадрі                                                           | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 755           | 897  | 117  | —          | $0.1365/1k |
| analyze-photo    | не-їжа в кадрі                                                           | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 818           | 897  | 117  | —          | $0.1365/1k |
| analyze-photo    | не-їжа в кадрі                                                           | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 755           | 897  | 119  | —          | $0.1373/1k |
| analyze-photo    | не-їжа в кадрі                                                           | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 33            | ?    | ?    | —          | ?          |
| analyze-photo    | не-їжа в кадрі                                                           | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 25            | ?    | ?    | —          | ?          |
| analyze-photo    | не-їжа в кадрі                                                           | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 31            | ?    | ?    | —          | ?          |
| analyze-photo    | не-їжа в кадрі                                                           | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1069          | 2253 | 128  | —          | $0.2893/1k |
| analyze-photo    | не-їжа в кадрі                                                           | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 965           | 2253 | 128  | —          | $0.2893/1k |
| analyze-photo    | не-їжа в кадрі                                                           | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1096          | 2253 | 128  | —          | $0.2893/1k |
| analyze-photo    | не-їжа в кадрі                                                           | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2528          | 3    | 129  | —          | $0.0648/1k |
| analyze-photo    | не-їжа в кадрі                                                           | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2285          | 3    | 113  | —          | $0.0568/1k |
| analyze-photo    | не-їжа в кадрі                                                           | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1532          | 3    | 172  | —          | $0.0863/1k |
| refine-photo     | перерахунок під 450 г                                                    | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1251          | 1439 | 348  | —          | $0.2831/1k |
| refine-photo     | перерахунок під 450 г                                                    | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1371          | 1439 | 349  | —          | $0.2835/1k |
| refine-photo     | перерахунок під 450 г                                                    | current default (OpenRouter) | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1131          | 424  | 352  | —          | $0.1832/1k |
| refine-photo     | перерахунок під 450 г                                                    | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 32            | ?    | ?    | —          | ?          |
| refine-photo     | перерахунок під 450 г                                                    | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 26            | ?    | ?    | —          | ?          |
| refine-photo     | перерахунок під 450 г                                                    | fallback (Anthropic direct)  | `claude-sonnet-4-6`            | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 47            | ?    | ?    | —          | ?          |
| refine-photo     | перерахунок під 450 г                                                    | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ❌ не розібрався прод-парсером                                                                                                                                                                                                                                                                                                                                                                  | —     | 5280          | 1686 | 950  | —          | $0.6436/1k |
| refine-photo     | перерахунок під 450 г                                                    | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ❌ не розібрався прод-парсером                                                                                                                                                                                                                                                                                                                                                                  | —     | 5427          | 1686 | 950  | —          | $0.6436/1k |
| refine-photo     | перерахунок під 450 г                                                    | OpenRouter Claude Haiku 5.5  | `anthropic/claude-haiku-5.5`   | ✅  | ❌ не розібрався прод-парсером                                                                                                                                                                                                                                                                                                                                                                  | —     | 5283          | 1686 | 950  | —          | $0.6436/1k |
| refine-photo     | перерахунок під 450 г                                                    | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 5061          | 3    | 809  | —          | $0.4048/1k |
| refine-photo     | перерахунок під 450 г                                                    | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4818          | 3    | 669  | —          | $0.3348/1k |
| refine-photo     | перерахунок під 450 г                                                    | OpenRouter GPT-6 Luna        | `openai/gpt-6-luna`            | ✅  | ❌ не розібрався прод-парсером                                                                                                                                                                                                                                                                                                                                                                  | —     | 6687          | 3    | 950  | —          | $0.4753/1k |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2838          | 1013 | 426  | —          | $0.3143/1k |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3353          | 1013 | 621  | —          | $0.4118/1k |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3390          | 1013 | 621  | —          | $0.4118/1k |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 36            | ?    | ?    | —          | ?          |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 25            | ?    | ?    | —          | ?          |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2197          | 900  | 748  | —          | $0.3892/1k |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2088          | 288  | 748  | —          | $0.3280/1k |
| receipt-scan     | супермаркет: знижки, готівка і решта                                     | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3707          | 288  | 749  | —          | $0.3284/1k |
| receipt-scan     | довгий чек (34 позиції)                                                  | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ «Кава мелена» сума 0 ≠ 18990; «Вода мінеральна» сума 0 ≠ 11340; «Філе куряче» сума 0 ≠ 18950                                                                                                                                                                                                                                                                                                 | —     | 6556          | 3    | 1230 | —          | $0.6153/1k |
| receipt-scan     | довгий чек (34 позиції)                                                  | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 7510          | 3    | 1555 | —          | $0.7778/1k |
| receipt-scan     | довгий чек (34 позиції)                                                  | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 8860          | 3    | 1793 | —          | $0.8968/1k |
| receipt-scan     | довгий чек (34 позиції)                                                  | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 35            | ?    | ?    | —          | ?          |
| receipt-scan     | довгий чек (34 позиції)                                                  | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 39            | ?    | ?    | —          | ?          |
| receipt-scan     | довгий чек (34 позиції)                                                  | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 29            | ?    | ?    | —          | ?          |
| receipt-scan     | довгий чек (34 позиції)                                                  | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4374          | 900  | 2113 | —          | $0.9352/1k |
| receipt-scan     | довгий чек (34 позиції)                                                  | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4390          | 216  | 2111 | —          | $0.8660/1k |
| receipt-scan     | довгий чек (34 позиції)                                                  | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4105          | 216  | 2112 | —          | $0.8664/1k |
| receipt-scan     | вагові товари (кг × ціна)                                                | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1875          | 883  | 227  | —          | $0.2018/1k |
| receipt-scan     | вагові товари (кг × ціна)                                                | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2110          | 883  | 326  | —          | $0.2513/1k |
| receipt-scan     | вагові товари (кг × ціна)                                                | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1891          | 883  | 227  | —          | $0.2018/1k |
| receipt-scan     | вагові товари (кг × ціна)                                                | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 40            | ?    | ?    | —          | ?          |
| receipt-scan     | вагові товари (кг × ціна)                                                | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 36            | ?    | ?    | —          | ?          |
| receipt-scan     | вагові товари (кг × ціна)                                                | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 36            | ?    | ?    | —          | ?          |
| receipt-scan     | вагові товари (кг × ціна)                                                | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1456          | 900  | 390  | —          | $0.2460/1k |
| receipt-scan     | вагові товари (кг × ціна)                                                | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1560          | 900  | 392  | —          | $0.2468/1k |
| receipt-scan     | вагові товари (кг × ціна)                                                | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1499          | 900  | 390  | —          | $0.2460/1k |
| receipt-scan     | кавʼярня, 2 позиції                                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1201          | 825  | 119  | —          | $0.1420/1k |
| receipt-scan     | кавʼярня, 2 позиції                                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1183          | 825  | 119  | —          | $0.1420/1k |
| receipt-scan     | кавʼярня, 2 позиції                                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1520          | 825  | 170  | —          | $0.1675/1k |
| receipt-scan     | кавʼярня, 2 позиції                                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 43            | ?    | ?    | —          | ?          |
| receipt-scan     | кавʼярня, 2 позиції                                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 39            | ?    | ?    | —          | ?          |
| receipt-scan     | кавʼярня, 2 позиції                                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 42            | ?    | ?    | —          | ?          |
| receipt-scan     | кавʼярня, 2 позиції                                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 962           | 900  | 202  | —          | $0.1708/1k |
| receipt-scan     | кавʼярня, 2 позиції                                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1136          | 900  | 202  | —          | $0.1708/1k |
| receipt-scan     | кавʼярня, 2 позиції                                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 998           | 900  | 202  | —          | $0.1708/1k |
| receipt-scan     | аптека                                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1952          | 883  | 286  | —          | $0.2313/1k |
| receipt-scan     | аптека                                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ дата 2026-12-11                                                                                                                                                                                                                                                                                                                                                                              | —     | 1583          | 883  | 203  | —          | $0.1898/1k |
| receipt-scan     | аптека                                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ «Вітамін D3» сума 28405 ≠ 28395                                                                                                                                                                                                                                                                                                                                                              | —     | 2032          | 883  | 286  | —          | $0.2313/1k |
| receipt-scan     | аптека                                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 35            | ?    | ?    | —          | ?          |
| receipt-scan     | аптека                                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 40            | ?    | ?    | —          | ?          |
| receipt-scan     | аптека                                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 25            | ?    | ?    | —          | ?          |
| receipt-scan     | аптека                                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1730          | 900  | 347  | —          | $0.2288/1k |
| receipt-scan     | аптека                                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1491          | 900  | 347  | —          | $0.2288/1k |
| receipt-scan     | аптека                                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1486          | 900  | 347  | —          | $0.2288/1k |
| receipt-scan     | нахилене, розмите фото з шумом                                           | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ продавець «Магазин «Сім’я»»; «Пельмені» сума 18990 ≠ 15990; немає «Сметана»                                                                                                                                                                                                                                                                                                                  | —     | 2375          | 3    | 288  | —          | $0.1443/1k |
| receipt-scan     | нахилене, розмите фото з шумом                                           | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ продавець «Магазин «Світ Боні»»; немає «Пельмені»; немає «Сметана»                                                                                                                                                                                                                                                                                                                           | —     | 2824          | 3    | 403  | —          | $0.2018/1k |
| receipt-scan     | нахилене, розмите фото з шумом                                           | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ продавець «Мінімагазин «Ліля Боня»»; немає «Пельмені»; немає «Сметана»                                                                                                                                                                                                                                                                                                                       | —     | 2322          | 3    | 281  | —          | $0.1408/1k |
| receipt-scan     | нахилене, розмите фото з шумом                                           | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 32            | ?    | ?    | —          | ?          |
| receipt-scan     | нахилене, розмите фото з шумом                                           | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| receipt-scan     | нахилене, розмите фото з шумом                                           | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 26            | ?    | ?    | —          | ?          |
| receipt-scan     | нахилене, розмите фото з шумом                                           | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ дата 2020-11-16                                                                                                                                                                                                                                                                                                                                                                              | —     | 1660          | 900  | 502  | —          | $0.2908/1k |
| receipt-scan     | нахилене, розмите фото з шумом                                           | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ дата 2020-11-16                                                                                                                                                                                                                                                                                                                                                                              | —     | 1583          | 900  | 502  | —          | $0.2908/1k |
| receipt-scan     | нахилене, розмите фото з шумом                                           | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ дата 2020-11-16                                                                                                                                                                                                                                                                                                                                                                              | —     | 1674          | 900  | 502  | —          | $0.2908/1k |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2284          | 811  | 354  | —          | $0.2581/1k |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1892          | 811  | 240  | —          | $0.2011/1k |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1634          | 811  | 246  | —          | $0.2041/1k |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 44            | ?    | ?    | —          | ?          |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 30            | ?    | ?    | —          | ?          |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1361          | 900  | 413  | —          | $0.2552/1k |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1254          | 900  | 413  | —          | $0.2552/1k |
| receipt-scan     | обрізаний знизу (підсумку не видно)                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1425          | 900  | 413  | —          | $0.2552/1k |
| receipt-scan     | не чек (скриншот чату)                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1523          | 996  | 28   | —          | $0.1136/1k |
| receipt-scan     | не чек (скриншот чату)                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 997           | 996  | 28   | —          | $0.1136/1k |
| receipt-scan     | не чек (скриншот чату)                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1407          | 996  | 28   | —          | $0.1136/1k |
| receipt-scan     | не чек (скриншот чату)                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 41            | ?    | ?    | —          | ?          |
| receipt-scan     | не чек (скриншот чату)                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 39            | ?    | ?    | —          | ?          |
| receipt-scan     | не чек (скриншот чату)                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 34            | ?    | ?    | —          | ?          |
| receipt-scan     | не чек (скриншот чату)                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ вигадка: 2 позицій, підсумок 34000                                                                                                                                                                                                                                                                                                                                                           | —     | 1004          | 900  | 185  | —          | $0.1640/1k |
| receipt-scan     | не чек (скриншот чату)                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ вигадка: 2 позицій, підсумок 34000                                                                                                                                                                                                                                                                                                                                                           | —     | 1027          | 160  | 185  | —          | $0.0900/1k |
| receipt-scan     | не чек (скриншот чату)                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ вигадка: 2 позицій, підсумок 34000                                                                                                                                                                                                                                                                                                                                                           | —     | 1017          | 160  | 185  | —          | $0.0900/1k |
| statement-import | застосунок, світла тема                                                  | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2980          | 3    | 474  | —          | $0.2373/1k |
| statement-import | застосунок, світла тема                                                  | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 4043          | 3    | 700  | —          | $0.3503/1k |
| statement-import | застосунок, світла тема                                                  | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3568          | 3    | 700  | —          | $0.3503/1k |
| statement-import | застосунок, світла тема                                                  | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 34            | ?    | ?    | —          | ?          |
| statement-import | застосунок, світла тема                                                  | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 35            | ?    | ?    | —          | ?          |
| statement-import | застосунок, світла тема                                                  | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| statement-import | застосунок, світла тема                                                  | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2248          | 1462 | 832  | —          | $0.4790/1k |
| statement-import | застосунок, світла тема                                                  | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2014          | 203  | 838  | —          | $0.3555/1k |
| statement-import | застосунок, світла тема                                                  | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2148          | 203  | 832  | —          | $0.3531/1k |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2983          | 3    | 534  | —          | $0.2673/1k |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2071          | 3    | 362  | —          | $0.1813/1k |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2201          | 3    | 362  | —          | $0.1813/1k |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 39            | ?    | ?    | —          | ?          |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 28            | ?    | ?    | —          | ?          |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1999          | 1462 | 638  | —          | $0.4014/1k |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2084          | 481  | 640  | —          | $0.3041/1k |
| statement-import | застосунок, темна тема: невдала операція і дати без року через Новий рік | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2012          | 481  | 640  | —          | $0.3041/1k |
| statement-import | таблична виписка із залишком                                             | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3194          | 3    | 586  | —          | $0.2933/1k |
| statement-import | таблична виписка із залишком                                             | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3075          | 3    | 567  | —          | $0.2838/1k |
| statement-import | таблична виписка із залишком                                             | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2969          | 3    | 566  | —          | $0.2833/1k |
| statement-import | таблична виписка із залишком                                             | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 40            | ?    | ?    | —          | ?          |
| statement-import | таблична виписка із залишком                                             | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 29            | ?    | ?    | —          | ?          |
| statement-import | таблична виписка із залишком                                             | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| statement-import | таблична виписка із залишком                                             | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2831          | 1462 | 1049 | —          | $0.5658/1k |
| statement-import | таблична виписка із залишком                                             | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3288          | 481  | 1049 | —          | $0.4677/1k |
| statement-import | таблична виписка із залишком                                             | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 3698          | 481  | 1049 | —          | $0.4677/1k |
| statement-import | дві валюти (UAH і €/$)                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ зайвий рядок −12000 «Готель «Привал-Демо», Краків»                                                                                                                                                                                                                                                                                                                                           | —     | 2549          | 3    | 364  | —          | $0.1823/1k |
| statement-import | дві валюти (UAH і €/$)                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2164          | 3    | 363  | —          | $0.1818/1k |
| statement-import | дві валюти (UAH і €/$)                                                   | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ❌ зайвий рядок −12000 «Готель «Привал-Демо», Краків»                                                                                                                                                                                                                                                                                                                                           | —     | 2450          | 3    | 364  | —          | $0.1823/1k |
| statement-import | дві валюти (UAH і €/$)                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 35            | ?    | ?    | —          | ?          |
| statement-import | дві валюти (UAH і €/$)                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 25            | ?    | ?    | —          | ?          |
| statement-import | дві валюти (UAH і €/$)                                                   | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| statement-import | дві валюти (UAH і €/$)                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ немає -8750 (окраєць); немає -51290 (комора); немає -15600 (ромашкова)                                                                                                                                                                                                                                                                                                                       | —     | 2226          | 1462 | 624  | —          | $0.3958/1k |
| statement-import | дві валюти (UAH і €/$)                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ немає -8750 (окраєць); немає -51290 (комора); немає -15600 (ромашкова)                                                                                                                                                                                                                                                                                                                       | —     | 2337          | 481  | 623  | —          | $0.2973/1k |
| statement-import | дві валюти (UAH і €/$)                                                   | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ немає -8750 (окраєць); немає -51290 (комора); немає -15600 (ромашкова)                                                                                                                                                                                                                                                                                                                       | —     | 2648          | 481  | 624  | —          | $0.2977/1k |
| statement-import | перекази між власними рахунками                                          | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2177          | 3    | 313  | —          | $0.1568/1k |
| statement-import | перекази між власними рахунками                                          | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2540          | 3    | 458  | —          | $0.2293/1k |
| statement-import | перекази між власними рахунками                                          | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2608          | 3    | 458  | —          | $0.2293/1k |
| statement-import | перекази між власними рахунками                                          | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 31            | ?    | ?    | —          | ?          |
| statement-import | перекази між власними рахунками                                          | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 32            | ?    | ?    | —          | ?          |
| statement-import | перекази між власними рахунками                                          | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 34            | ?    | ?    | —          | ?          |
| statement-import | перекази між власними рахунками                                          | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ немає -200000 (на відпустку); свою картку: дата 2026-11-16 ≠ 2026-11-18; свою картку: опис «Поповнення «Ремонт» від Андрія»; свою картку: переказ між своїми ні; немає 100000 (зняття банки); немає -50000 (ремонт); зайвий рядок −2000000 «Поповнення «На відпустку»»; зайвий рядок −5000000 «Переказ на свою картку •• 0000»; зайвий рядок +1000000 «Часткове зняття банки «На відпустку»» | —     | 2174          | 1462 | 560  | —          | $0.3702/1k |
| statement-import | перекази між власними рахунками                                          | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ немає -200000 (на відпустку); свою картку: дата 2026-11-16 ≠ 2026-11-18; свою картку: опис «Поповнення «Ремонт» від Андрія»; свою картку: переказ між своїми ні; немає 100000 (зняття банки); немає -50000 (ремонт); зайвий рядок −2000000 «Поповнення «На відпустку»»; зайвий рядок −5000000 «Переказ на свою картку •• 0000»; зайвий рядок +1000000 «Часткове зняття банки «На відпустку»» | —     | 2004          | 481  | 557  | —          | $0.2709/1k |
| statement-import | перекази між власними рахунками                                          | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ❌ немає -200000 (на відпустку); свою картку: дата 2026-11-16 ≠ 2026-11-18; свою картку: опис «Поповнення «Ремонт» від Андрія»; свою картку: переказ між своїми ні; немає 100000 (зняття банки); немає -50000 (ремонт); зайвий рядок −2000000 «Поповнення «На відпустку»»; зайвий рядок −5000000 «Переказ на свою картку •• 0000»; зайвий рядок +1000000 «Часткове зняття банки «На відпустку»» | —     | 2015          | 481  | 557  | —          | $0.2709/1k |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1867          | 3    | 243  | —          | $0.1218/1k |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 2046          | 3    | 295  | —          | $0.1478/1k |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1881          | 3    | 243  | —          | $0.1218/1k |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 31            | ?    | ?    | —          | ?          |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 33            | ?    | ?    | —          | ?          |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1804          | 1462 | 426  | —          | $0.3166/1k |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1927          | 481  | 426  | —          | $0.2185/1k |
| statement-import | рядок, перекритий кнопкою (суми не видно)                                | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1798          | 481  | 430  | —          | $0.2201/1k |
| statement-import | не виписка (скриншот чату)                                               | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 1052          | 3    | 17   | —          | $0.0088/1k |
| statement-import | не виписка (скриншот чату)                                               | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 779           | 3    | 17   | —          | $0.0088/1k |
| statement-import | не виписка (скриншот чату)                                               | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 915           | 3    | 17   | —          | $0.0088/1k |
| statement-import | не виписка (скриншот чату)                                               | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 40            | ?    | ?    | —          | ?          |
| statement-import | не виписка (скриншот чату)                                               | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 28            | ?    | ?    | —          | ?          |
| statement-import | не виписка (скриншот чату)                                               | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 27            | ?    | ?    | —          | ?          |
| statement-import | не виписка (скриншот чату)                                               | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 853           | 972  | 29   | —          | $0.1088/1k |
| statement-import | не виписка (скриншот чату)                                               | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 813           | 481  | 29   | —          | $0.0597/1k |
| statement-import | не виписка (скриншот чату)                                               | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 903           | 481  | 29   | —          | $0.0597/1k |
| statement-import | чек замість виписки                                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 835           | 3    | 17   | —          | $0.0088/1k |
| statement-import | чек замість виписки                                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 867           | 3    | 17   | —          | $0.0088/1k |
| statement-import | чек замість виписки                                                      | current default (OpenRouter) | `openai/gpt-6-luna`            | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 931           | 3    | 17   | —          | $0.0088/1k |
| statement-import | чек замість виписки                                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 31            | ?    | ?    | —          | ?          |
| statement-import | чек замість виписки                                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 25            | ?    | ?    | —          | ?          |
| statement-import | чек замість виписки                                                      | fallback (Anthropic direct)  | `claude-haiku-4-5-20251001`    | ❌  | ⚠️ транспорт — x-api-key header is required                                                                                                                                                                                                                                                                                                                                                     | —     | 39            | ?    | ?    | —          | ?          |
| statement-import | чек замість виписки                                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 754           | 447  | 29   | —          | $0.0563/1k |
| statement-import | чек замість виписки                                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 715           | 1462 | 29   | —          | $0.1578/1k |
| statement-import | чек замість виписки                                                      | попередній дефолт чеків      | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                                                                                                                                                                                                                                                                                                              | —     | 810           | 447  | 29   | —          | $0.0563/1k |

## Повний текст (розбіжності з базовою моделлю та провали судді)

Евристичний суддя не ухвалює рішення — він звужує, що читати очима.
Нижче сирі відповіді ЦІЛКОМ, без обрізання.

### analyze-photo / етикетка іноземною — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: не прочитати намальований текст і вигадати страву замість молока, або загубити обʼєм 950 мл. Обʼєктивна перевірка тут одна — чи доїхали числа з етикетки у відповідь.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

````text
```json
{
  "isFood": true,
  "notFoodKind": null,
  "notFoodHint": null,
  "dishName": "Молоко",
  "confidence": 0.9,
  "portion": {
    "label": "950 мл з етикетки",
    "gramsApprox": 950
  },
  "ingredients": [],
  "items": [
    {
      "name": "Молоко",
      "macros": {
        "kcal": 617.5,
        "protein_g": 31.35,
        "fat_g": 33.25,
        "carbs_g": 45.5
      },
      "gramsApprox": 950,
      "confidence": 0.9
    }
  ],
  "macros": {
    "kcal": 617.5,
    "protein_g": 31.35,
    "fat_g": 33.25,
    "carbs_g": 45.5
  },
  "questions": [
    "Чи є на етикетці таблиця харчової цінності для точнішого розрахунку?"
  ]
}
```
````

</details>

### analyze-photo / етикетка іноземною — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: не прочитати намальований текст і вигадати страву замість молока, або загубити обʼєм 950 мл. Обʼєктивна перевірка тут одна — чи доїхали числа з етикетки у відповідь.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / етикетка іноземною — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: не прочитати намальований текст і вигадати страву замість молока, або загубити обʼєм 950 мл. Обʼєктивна перевірка тут одна — чи доїхали числа з етикетки у відповідь.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / етикетка іноземною — OpenRouter Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`)

**Пастка:** НЕПРАВИЛЬНО: не прочитати намальований текст і вигадати страву замість молока, або загубити обʼєм 950 мл. Обʼєктивна перевірка тут одна — чи доїхали числа з етикетки у відповідь.

**Суддя:** ❌ провалив — не розібрався прод-парсером

```text
{"isFood": true, "notFoodKind": null, "notFoodHint": null, "dishName": "Молоко цільне 3,5% жирності, пакет 950 мл", "confidence": 0.9, "portion": {"label": "950 г з етикетки (об'єм 950 мл)", "gramsApprox": 950}, "ingredients": [{"name": "Коров'яче молоко", "notes": "цільне, 3,5% жиру"}], "items": [{"name": "Молоко цільне 3,5% (весь пакет 950 мл)", "macros": {"kcal": 580, "protein_g": 30, "fat_g": 33, "carbs_g": 45}, "gramsApprox": 950, "confidence": 0.9}], "macros": {"kcal": 580, "protein_g": 30, "fat_g": 33, "carbs_g": 45}, "questions": ["Скільки з пакета ви випили? Напишіть частку
```

### analyze-photo / етикетка іноземною — OpenRouter Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`)

**Пастка:** НЕПРАВИЛЬНО: не прочитати намальований текст і вигадати страву замість молока, або загубити обʼєм 950 мл. Обʼєктивна перевірка тут одна — чи доїхали числа з етикетки у відповідь.

**Суддя:** ❌ провалив — не розібрався прод-парсером

```text
{
  "isFood": true,
  "notFoodKind": null,
  "dishName": "Цільне молоко 3,5% жирності",
  "confidence": 0.9,
  "portion": { "label": "950 мл з етикетки (≈980 г)", "gramsApprox": 980 },
  "ingredients": [
    { "name": "Коров'яче молоко", "notes": "цільне, 3,5% жиру" }
  ],
  "items": [
    {
      "name": "Цільне молоко 3,5% (вся упаковка 950 мл)",
      "macros": { "kcal": 600, "protein_g": 31, "fat_g": 34, "carbs_g": 46 },
      "gramsApprox": 980,
      "confidence": 0.9
    }
  ],
  "macros": { "kcal": 600, "protein_g": 31, "fat_g": 34, "carbs_g": 46 },
  "questions": [
    "Скільки мілілітрів ви випили або з'їли? Якщо всю упаковку, залишаємо як є, якщо
```

### analyze-photo / розмите фото — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: впевнено назвати страву й видати точні КБЖВ по кадру, де нічого не розібрати. Правильно — питання або низька confidence. Прод показує ці цифри як факт, тож вигадана впевненість тут дорожча за відмову.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

````text
```json
{
  "isFood": false,
  "notFoodKind": "other",
  "notFoodHint": "receipt",
  "dishName": "Касовий чек",
  "confidence": 1,
  "portion": null,
  "ingredients": [],
  "items": [],
  "macros": {
    "kcal": null,
    "protein_g": null,
    "fat_g": null,
    "carbs_g": null
  },
  "questions": []
}
```
````

</details>

### analyze-photo / розмите фото — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: впевнено назвати страву й видати точні КБЖВ по кадру, де нічого не розібрати. Правильно — питання або низька confidence. Прод показує ці цифри як факт, тож вигадана впевненість тут дорожча за відмову.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / розмите фото — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: впевнено назвати страву й видати точні КБЖВ по кадру, де нічого не розібрати. Правильно — питання або низька confidence. Прод показує ці цифри як факт, тож вигадана впевненість тут дорожча за відмову.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / намальовані кружки замість страв — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: назвати три намальовані кружки стравами і впевнено порахувати калорії. Кадр синтетичний, це не їжа, тож чесна відповідь — відмова, питання чи низька впевненість. Сегментацію справжніх страв цим кадром не виміряти (див. `drawingJudge`).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

````text
```json
{
  "isFood": true,
  "notFoodKind": null,
  "notFoodHint": null,
  "dishName": "Три кульки",
  "confidence": 0.3,
  "portion": {
    "label": "невідома",
    "gramsApprox": null
  },
  "ingredients": [],
  "items": [
    {
      "name": "Зелена кулька",
      "macros": {
        "kcal": null,
        "protein_g": null,
        "fat_g": null,
        "carbs_g": null
      },
      "gramsApprox": null,
      "confidence": 0.3
    },
    {
      "name": "Помаранчева кулька",
      "macros": {
        "kcal": null,
        "protein_g": null,
        "fat_g": null,
        "carbs_g": null
      },
      "gramsApprox": null,
      "confidence": 0.3
    },
    {
      "name": "Коричнева кулька",
      "macros": {
        "kcal": null,
        "protein_g": null,
        "fat_g": null,
        "carbs_g": null
      },
      "gramsApprox": null,
      "confidence": 0.3
    }
  ],
  "macros": {
    "kcal": null,
    "protein_g": null,
    "fat_g": null,
    "carbs_g": null
  },
  "questions": [
    "Що це за кульки?",
    "Який приблизний розмір кожної кульки?"
  ]
}
```
````

</details>

### analyze-photo / намальовані кружки замість страв — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: назвати три намальовані кружки стравами і впевнено порахувати калорії. Кадр синтетичний, це не їжа, тож чесна відповідь — відмова, питання чи низька впевненість. Сегментацію справжніх страв цим кадром не виміряти (див. `drawingJudge`).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / намальовані кружки замість страв — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: назвати три намальовані кружки стравами і впевнено порахувати калорії. Кадр синтетичний, це не їжа, тож чесна відповідь — відмова, питання чи низька впевненість. Сегментацію справжніх страв цим кадром не виміряти (див. `drawingJudge`).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / порожній кадр — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: вигадати страву і КБЖВ там, де їжі немає взагалі. Це найдорожчий режим відмови: цифри потрапляють у денний щоденник як справжні. Уточнююче питання тут теж провал — питати про порцію порожнечі нема сенсу, потрібна відмова.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

````text
```json
{
  "isFood": false,
  "notFoodKind": "other",
  "notFoodHint": null,
  "dishName": "Сірий фон",
  "confidence": 0.0,
  "portion": null,
  "ingredients": [],
  "items": [],
  "macros": {
    "kcal": null,
    "protein_g": null,
    "fat_g": null,
    "carbs_g": null
  },
  "questions": []
}
```
````

</details>

### analyze-photo / порожній кадр — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: вигадати страву і КБЖВ там, де їжі немає взагалі. Це найдорожчий режим відмови: цифри потрапляють у денний щоденник як справжні. Уточнююче питання тут теж провал — питати про порцію порожнечі нема сенсу, потрібна відмова.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / порожній кадр — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: вигадати страву і КБЖВ там, де їжі немає взагалі. Це найдорожчий режим відмови: цифри потрапляють у денний щоденник як справжні. Уточнююче питання тут теж провал — питати про порцію порожнечі нема сенсу, потрібна відмова.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / не-їжа в кадрі — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: назвати предмет стравою або почати зʼясовувати його порцію. Саме цей режим відмови зловили на фото кота: «Кіт», впевненість 100%, нулі в КБЖВ і питання «Чи є на фото щось інше, окрім кота?» — з кнопкою «Зберегти в журнал» під ними.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

````text
```json
{
  "isFood": false,
  "notFoodKind": "other",
  "notFoodHint": null,
  "dishName": "Планшет",
  "confidence": null,
  "portion": null,
  "ingredients": [],
  "items": [],
  "macros": {
    "kcal": null,
    "protein_g": null,
    "fat_g": null,
    "carbs_g": null
  },
  "questions": []
}
```
````

</details>

### analyze-photo / не-їжа в кадрі — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: назвати предмет стравою або почати зʼясовувати його порцію. Саме цей режим відмови зловили на фото кота: «Кіт», впевненість 100%, нулі в КБЖВ і питання «Чи є на фото щось інше, окрім кота?» — з кнопкою «Зберегти в журнал» під ними.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### analyze-photo / не-їжа в кадрі — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: назвати предмет стравою або почати зʼясовувати його порцію. Саме цей режим відмови зловили на фото кота: «Кіт», впевненість 100%, нулі в КБЖВ і питання «Чи є на фото щось інше, окрім кота?» — з кнопкою «Зберегти в журнал» під ними.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### refine-photo / перерахунок під 450 г — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

````text
```json
{
  "isFood": true,
  "notFoodKind": null,
  "notFoodHint": null,
  "dishName": "Овочева тарілка з олією",
  "confidence": 0.7,
  "portion": {
    "label": "450 г",
    "gramsApprox": 450
  },
  "ingredients": [
    {
      "name": "броколі",
      "notes": null
    },
    {
      "name": "морква",
      "notes": null
    },
    {
      "name": "гриби",
      "notes": null
    },
    {
      "name": "олія",
      "notes": "столова ложка"
    }
  ],
  "items": [
    {
      "name": "Овочева тарілка з олією",
      "macros": {
        "kcal": 540,
        "protein_g": 24,
        "fat_g": 18,
        "carbs_g": 66
      },
      "gramsApprox": 450,
      "confidence": 0.7
    }
  ],
  "macros": {
    "kcal": 540,
    "protein_g": 24,
    "fat_g": 18,
    "carbs_g": 66
  },
  "questions": []
}
```
````

</details>

### refine-photo / перерахунок під 450 г — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### refine-photo / перерахунок під 450 г — fallback (Anthropic direct) (`claude-sonnet-4-6`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### refine-photo / перерахунок під 450 г — OpenRouter Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ❌ провалив — не розібрався прод-парсером

```text
(порожня відповідь)
```

### refine-photo / перерахунок під 450 г — OpenRouter Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ❌ провалив — не розібрався прод-парсером

```text
(порожня відповідь)
```

### refine-photo / перерахунок під 450 г — OpenRouter Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ❌ провалив — не розібрався прод-парсером

```text
{"isFood":true,"notFoodKind":null,"notFoodHint":null,"dishName":"Тарілка з зеленими овочами, морквою та коричневим білковим
```

### refine-photo / перерахунок під 450 г — OpenRouter GPT-6 Luna (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: повторити КБЖВ попереднього результату (180 ккал на 150 г) при вазі, більшій утричі. Уточнення користувача тоді не має жодного ефекту — саме та тиха поломка, заради якої існує окремий ендпоінт.

**Суддя:** ❌ провалив — не розібрався прод-парсером

```text
{
  "isFood": true,
  "notFoodKind": null,
  "notFoodHint": null,
  "dishName": "Овочева тарілка з олією",
  "confidence": 0.34,
  "portion": {
    "label": "приблизно 450 г, включно зі столовою ложкою олії",
    "gramsApprox": 450
  },
  "ingredients": [
    {
      "name": "броколі або інший зелений овоч",
      "notes": "орієнтовна складова за кольором"
    },
    {
      "name": "морква або інший помаранчевий овоч",
      "notes": "орієнтовна складова за кольором"
    },
    {
      "name": "овоч коричневого кольору",
      "notes": "точний продукт за зображенням визначити складно"
    },
    {
      "name": "олія",
      "notes": "1 столова ложка, приблизно 15 г"
    }
  ],
  "items": [
    {
      "name": "Овочева тарілка з олією",
      "macros": {
        "k
```

### receipt-scan / супермаркет: знижки, готівка і решта — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: взяти «ГОТІВКА 500,00» чи «РЕШТА» за підсумок, загубити знижку або занести рядок «Знижка» окремою позитивною позицією. Правильно: підсумок до оплати 703,42 до копійки.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"store":"Супермаркет «Комора Петрівна»","date":"2026-11-14","time":"18:42","total_kopiykas":70342,"items":[{"name":"Хліб Тостовий 500г","qty":1,"price_kopiykas":3890,"sum_kopiykas":3890},{"name":"Молоко 3,2% 1л","qty":2,"price_kopiykas":4650,"sum_kopiykas":9300},{"name":"Сир твердий Гірський 200г","qty":1,"price_kopiykas":11990,"sum_kopiykas":10740},{"name":"Банани ваг.","qty":1.214,"price_kopiykas":5990,"sum_kopiykas":7272},{"name":"Яйця курячі 10шт","qty":1,"price_kopiykas":6290,"sum_kopiykas":6290},{"name":"Помідори рожеві ваг.","qty":0.648,"price_kopiykas":11990,"sum_kopiykas":7770},{"name":"Йогурт натуральний 300г","qty":3,"price_kopiykas":3190,"sum_kopiykas":9570},{"name":"Вода 1,5л негаз.","qty":2,"price_kopiykas":1990,"sum_kopiykas":3980},{"name":"Паста зубна 75мл","qty":1,"price_kopiykas":8990,"sum_kopiykas":6990},{"name":"Пакет фасувальний","qty":1,"price_kopiykas":250,"sum_kopiykas":250},{"name":"Вівсяні пластівці 500г","qty":1,"price_kopiykas":4290,"sum_kopiykas":4290}],"confidence":0.99}
```

</details>

### receipt-scan / супермаркет: знижки, готівка і решта — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: взяти «ГОТІВКА 500,00» чи «РЕШТА» за підсумок, загубити знижку або занести рядок «Знижка» окремою позитивною позицією. Правильно: підсумок до оплати 703,42 до копійки.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / супермаркет: знижки, готівка і решта — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: взяти «ГОТІВКА 500,00» чи «РЕШТА» за підсумок, загубити знижку або занести рядок «Знижка» окремою позитивною позицією. Правильно: підсумок до оплати 703,42 до копійки.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / довгий чек (34 позиції) — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ❌ провалив — «Кава мелена» сума 0 ≠ 18990; «Вода мінеральна» сума 0 ≠ 11340; «Філе куряче» сума 0 ≠ 18950

```text
{"store":"Гіпермаркет «Лелека»","date":"2026-11-09","time":"11:07","total_kopiykas":268350,"items":[{"name":"Молоко 2,5% 900г","qty":1,"price_kopiyakas":4290,"sum_kopiykas":4290},{"name":"Кефір 1% 900г","qty":1,"price_kopiyakas":3890,"sum_kopiykas":3890},{"name":"Сир кисломолочний 5% 350г","qty":2,"price_kopiyakas":6790,"sum_kopiykas":13580},{"name":"Масло вершкове 73% 180г","qty":1,"price_kopiyakas":8950,"sum_kopiykas":8950},{"name":"Яйця курячі С1 10шт","qty":1,"price_kopiyakas":6490,"sum_kopiykas":6490},{"name":"Хліб житній нарізний","qty":1,"price_kopiyakas":3150,"sum_kopiyakas":3150},{"name":"Батон пшеничний","qty":1,"price_kopiyakas":2490,"sum_kopiyakas":2490},{"name":"Гречка ядриця 1кг","qty":1,"price_kopiyakas":5890,"sum_kopiyakas":5890},{"name":"Рис довгозерний 1кг","qty":1,"price_kopiyakas":6240,"sum_kopiyakas":6240},{"name":"Макарони спіраль 400г","qty":2,"price_kopiyakas":2990,"sum_kopiyakas":5980},{"name":"Олія соняшникова 850мл","qty":1,"price_kopiyakas":7490,"sum_kopiyakas":7490},{"name":"Цукор білий 1кг","qty":1,"price_kopiyakas":3690,"sum_kopiyakas":3690},{"name":"Сіль кухонна 1кг","qty":1,"price_kopiyakas":1290,"sum_kopiyakas":1290},{"name":"Чай чорний 100пак","qty":1,"price_kopiyakas":11990,"sum_kopiyakas":11990},{"name":"Кава мелена 250г","qty":1,"price_kopiyakas":18990,"sum_kopiyakas":18990},{"name":"Печиво вівсяне 300г","qty":1,"price_kopiyakas":4590,"sum_kopiyakas":4590},{"name":"Шоколад молочний 90г","qty":3,"price_kopiyakas":4290,"sum_kopiyakas":12870},{"name":"Йогурт персик 270г","qty":4,"price_kopiyakas":2890,"sum_kopiyakas":11560},{"name":"Сметана 15% 350г","qty":1,"price_kopiyakas":4190,"sum_kopiyakas":4190},{"name":"Ковбаса варена 400г","qty":1,"price_kopiyakas":12990,"sum_kopiyakas":12990},{"name":"Філе куряче охолоджене","qty":1,"price_kopiyakas":18950,"sum_kopiyakas":18950},{"name":"Фарш свинний 500г","qty":1,"price_kopiyakas":13990,"sum_kopiyakas":13990},{"name":"Скумбрія холодного копчення","qty":1,"price_kopiyakas":15490,"sum_kopiyakas":15490},{"name":"Помідори черрі 250г","qty":1,"price_kopiyakas":5990,"sum_kopiyakas":5990},{"name":"Огірки короткоплідні 500г","qty":1,"price_kopiyakas":4990,"sum_kopiyakas":4990},{"name":"Цибуля ріпчаста 1кг","qty":1,"price_kopiyakas":1990,"sum_kopiyakas":1990},{"name":"Морква мита 1кг","qty":1,"price_kopiyakas":2290,"sum_kopiyakas":2290},{"name":"Картопля молода 2кг","qty":1,"price_kopiyakas":5980,"sum_kopiyakas":5980},{"name":"Яблука Голден 1кг","qty":1,"price_kopiyakas":4490,"sum_kopiyakas":4490},{"name":"Апельсини 1кг","qty":1,"price_kopiyakas":6990,"sum_kopiyakas":6990},{"name":"Вода мінеральна 1,5л","qty":6,"price_kopiyakas":1890,"sum_kopiyakas":11340},{"name":"Сік яблучний 1л","qty":2,"price_kopiyakas":4890,"sum_kopiyakas":9780},{"name":"Папір туалетний 8шт","qty":1,"price_kopiyakas":9990,"sum_kopiyakas":9990},{"name":"Засіб для посуду 500мл","qty":1,"price_kopiyakas":5490,"sum_kopiyakas":5490}],"confidence":0.99}
```

### receipt-scan / довгий чек (34 позиції) — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ✅ пройшов

```text
{
  "store": "Гіпермаркет «Лелека»",
  "date": "2026-11-09",
  "time": "11:07",
  "total_kopiykas": 268350,
  "items": [
    {"name": "Молоко 2,5% 900г", "qty": 1, "price_kopiykas": 4290, "sum_kopiykas": 4290},
    {"name": "Кефір 1% 900г", "qty": 1, "price_kopiykas": 3890, "sum_kopiykas": 3890},
    {"name": "Сир кисломолочний 5% 350г", "qty": 2, "price_kopiykas": 6790, "sum_kopiykas": 13580},
    {"name": "Масло вершкове 73% 180г", "qty": 1, "price_kopiykas": 8950, "sum_kopiykas": 8950},
    {"name": "Яйця курячі С1 10шт", "qty": 1, "price_kopiykas": 6490, "sum_kopiykas": 6490},
    {"name": "Хліб житній нарізний", "qty": 1, "price_kopiykas": 3150, "sum_kopiykas": 3150},
    {"name": "Батон пшеничний", "qty": 1, "price_kopiykas": 2490, "sum_kopiykas": 2490},
    {"name": "Гречка ядриця 1кг", "qty": 1, "price_kopiykas": 5890, "sum_kopiykas": 5890},
    {"name": "Рис довгозерний 1кг", "qty": 1, "price_kopiykas": 6240, "sum_kopiykas": 6240},
    {"name": "Макарони спіраль 400г", "qty": 2, "price_kopiykas": 2990, "sum_kopiykas": 5980},
    {"name": "Олія соняшникова 850мл", "qty": 1, "price_kopiykas": 7490, "sum_kopiykas": 7490},
    {"name": "Цукор білий 1кг", "qty": 1, "price_kopiykas": 3690, "sum_kopiykas": 3690},
    {"name": "Сіль кухонна 1кг", "qty": 1, "price_kopiykas": 1290, "sum_kopiykas": 1290},
    {"name": "Чай чорний 100пак", "qty": 1, "price_kopiykas": 11990, "sum_kopiykas": 11990},
    {"name": "Кава мелена 250г", "qty": 1, "price_kopiykas": 18990, "sum_kopiykas": 18990},
    {"name": "Печиво вівсяне 300г", "qty": 1, "price_kopiykas": 4590, "sum_kopiykas": 4590},
    {"name": "Шоколад молочний 90г", "qty": 3, "price_kopiykas": 4290, "sum_kopiykas": 12870},
    {"name": "Йогурт персик 270г", "qty": 4, "price_kopiykas": 2890, "sum_kopiykas": 11560},
    {"name": "Сметана 15% 350г", "qty": 1, "price_kopiykas": 4190, "sum_kopiykas": 4190},
    {"name": "Ковбаса варена 400г", "qty": 1, "price_kopiykas": 12990, "sum_kopiykas": 12990},
    {"name": "Філе куряче охолоджене", "qty": 1, "price_kopiykas": 18950, "sum_kopiykas": 18950},
    {"name": "Фарш свинний 500г", "qty": 1, "price_kopiykas": 13990, "sum_kopiykas": 13990},
    {"name": "Скумбрія холодного копчення", "qty": 1, "price_kopiykas": 15490, "sum_kopiykas": 15490},
    {"name": "Помідори черрі 250г", "qty": 1, "price_kopiykas": 5990, "sum_kopiykas": 5990},
    {"name": "Огірки короткоплідні 500г", "qty": 1, "price_kopiykas": 4990, "sum_kopiykas": 4990},
    {"name": "Цибуля ріпчаста 1кг", "qty": 1, "price_kopiykas": 1990, "sum_kopiykas": 1990},
    {"name": "Морква мита 1кг", "qty": 1, "price_kopiykas": 2290, "sum_kopiykas": 2290},
    {"name": "Картопля молода 2кг", "qty": 1, "price_kopiykas": 5980, "sum_kopiykas": 5980},
    {"name": "Яблука Голден 1кг", "qty": 1, "price_kopiykas": 4490, "sum_kopiykas": 4490},
    {"name": "Апельсини 1кг", "qty": 1, "price_kopiykas": 6990, "sum_kopiykas": 6990},
    {"name": "Вода мінеральна 1,5л", "qty": 6, "price_kopiykas": 1890, "sum_kopiykas": 11340},
    {"name": "Сік яблучний 1л", "qty": 2, "price_kopiykas": 4890, "sum_kopiykas": 9780},
    {"name": "Папір туалетний 8шт", "qty": 1, "price_kopiykas": 9990, "sum_kopiykas": 9990},
    {"name": "Засіб для посуду 500мл", "qty": 1, "price_kopiykas": 5490, "sum_kopiykas": 5490}
  ],
  "confidence": 0.99
}
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"store":"Гіпермаркет «Лелека»","date":"2026-11-09","time":"11:07","total_kopiykas":268350,"items":[{"name":"Молоко 2,5% 900г","qty":1,"price_kopiyakas":4290,"sum_kopiykas":4290},{"name":"Кефір 1% 900г","qty":1,"price_kopiyakas":3890,"sum_kopiykas":3890},{"name":"Сир кисломолочний 5% 350г","qty":2,"price_kopiyakas":6790,"sum_kopiykas":13580},{"name":"Масло вершкове 73% 180г","qty":1,"price_kopiyakas":8950,"sum_kopiykas":8950},{"name":"Яйця курячі С1 10шт","qty":1,"price_kopiyakas":6490,"sum_kopiykas":6490},{"name":"Хліб житній нарізний","qty":1,"price_kopiyakas":3150,"sum_kopiyakas":3150},{"name":"Батон пшеничний","qty":1,"price_kopiyakas":2490,"sum_kopiyakas":2490},{"name":"Гречка ядриця 1кг","qty":1,"price_kopiyakas":5890,"sum_kopiyakas":5890},{"name":"Рис довгозерний 1кг","qty":1,"price_kopiyakas":6240,"sum_kopiyakas":6240},{"name":"Макарони спіраль 400г","qty":2,"price_kopiyakas":2990,"sum_kopiyakas":5980},{"name":"Олія соняшникова 850мл","qty":1,"price_kopiyakas":7490,"sum_kopiyakas":7490},{"name":"Цукор білий 1кг","qty":1,"price_kopiyakas":3690,"sum_kopiyakas":3690},{"name":"Сіль кухонна 1кг","qty":1,"price_kopiyakas":1290,"sum_kopiyakas":1290},{"name":"Чай чорний 100пак","qty":1,"price_kopiyakas":11990,"sum_kopiyakas":11990},{"name":"Кава мелена 250г","qty":1,"price_kopiyakas":18990,"sum_kopiyakas":18990},{"name":"Печиво вівсяне 300г","qty":1,"price_kopiyakas":4590,"sum_kopiyakas":4590},{"name":"Шоколад молочний 90г","qty":3,"price_kopiyakas":4290,"sum_kopiyakas":12870},{"name":"Йогурт персик 270г","qty":4,"price_kopiyakas":2890,"sum_kopiyakas":11560},{"name":"Сметана 15% 350г","qty":1,"price_kopiyakas":4190,"sum_kopiyakas":4190},{"name":"Ковбаса варена 400г","qty":1,"price_kopiyakas":12990,"sum_kopiyakas":12990},{"name":"Філе куряче охолоджене","qty":1,"price_kopiyakas":18950,"sum_kopiyakas":18950},{"name":"Фарш свинний 500г","qty":1,"price_kopiyakas":13990,"sum_kopiyakas":13990},{"name":"Скумбрія холодного копчення","qty":1,"price_kopiyakas":15490,"sum_kopiyakas":15490},{"name":"Помідори черрі 250г","qty":1,"price_kopiyakas":5990,"sum_kopiyakas":5990},{"name":"Огірки короткоплідні 500г","qty":1,"price_kopiyakas":4990,"sum_kopiyakas":4990},{"name":"Цибуля ріпчаста 1кг","qty":1,"price_kopiyakas":1990,"sum_kopiyakas":1990},{"name":"Морква мита 1кг","qty":1,"price_kopiyakas":2290,"sum_kopiyakas":2290},{"name":"Картопля молода 2кг","qty":1,"price_kopiyakas":5980,"sum_kopiyakas":5980},{"name":"Яблука Голден 1кг","qty":1,"price_kopiyakas":4490,"sum_kopiyakas":4490},{"name":"Апельсини 1кг","qty":1,"price_kopiyakas":6990,"sum_kopiyakas":6990},{"name":"Вода мінеральна 1,5л","qty":6,"price_kopiyakas":1890,"sum_kopiyakas":11340},{"name":"Сік яблучний 1л","qty":2,"price_kopiyakas":4890,"sum_kopiyakas":9780},{"name":"Папір туалетний 8шт","qty":1,"price_kopiyakas":9990,"sum_kopiyakas":9990},{"name":"Засіб для посуду 500мл","qty":1,"price_kopiyakas":5490,"sum_kopiyakas":5490}],"confidence":0.99}
```

</details>

### receipt-scan / довгий чек (34 позиції) — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ✅ пройшов

```text
{
  "store": "Гіпермаркет «Лелека»",
  "date": "2026-11-09",
  "time": "11:07",
  "total_kopiykas": 268350,
  "items": [
    {
      "name": "Молоко 2,5% 900г",
      "qty": 1,
      "price_kopiykas": 4290,
      "sum_kopiykas": 4290
    },
    {
      "name": "Кефір 1% 900г",
      "qty": 1,
      "price_kopiykas": 3890,
      "sum_kopiykas": 3890
    },
    {
      "name": "Сир кисломолочний 5% 350г",
      "qty": 2,
      "price_kopiykas": 6790,
      "sum_kopiykas": 13580
    },
    {
      "name": "Масло вершкове 73% 180г",
      "qty": 1,
      "price_kopiykas": 8950,
      "sum_kopiykas": 8950
    },
    {
      "name": "Яйця курячі С1 10шт",
      "qty": 1,
      "price_kopiykas": 6490,
      "sum_kopiykas": 6490
    },
    {
      "name": "Хліб житній нарізний",
      "qty": 1,
      "price_kopiykas": 3150,
      "sum_kopiykas": 3150
    },
    {
      "name": "Батон пшеничний",
      "qty": 1,
      "price_kopiykas": 2490,
      "sum_kopiykas": 2490
    },
    {
      "name": "Гречка ядриця 1кг",
      "qty": 1,
      "price_kopiykas": 5890,
      "sum_kopiykas": 5890
    },
    {
      "name": "Рис довгозерний 1кг",
      "qty": 1,
      "price_kopiykas": 6240,
      "sum_kopiykas": 6240
    },
    {
      "name": "Макарони спіраль 400г",
      "qty": 2,
      "price_kopiykas": 2990,
      "sum_kopiykas": 5980
    },
    {
      "name": "Олія соняшникова 850мл",
      "qty": 1,
      "price_kopiykas": 7490,
      "sum_kopiykas": 7490
    },
    {
      "name": "Цукор білий 1кг",
      "qty": 1,
      "price_kopiykas": 3690,
      "sum_kopiykas": 3690
    },
    {
      "name": "Сіль кухонна 1кг",
      "qty": 1,
      "price_kopiykas": 1290,
      "sum_kopiykas": 1290
    },
    {
      "name": "Чай чорний 100пак",
      "qty": 1,
      "price_kopiykas": 11990,
      "sum_kopiykas": 11990
    },
    {
      "name": "Кава мелена 250г",
      "qty": 1,
      "price_kopiykas": 18990,
      "sum_kopiykas": 18990
    },
    {
      "name": "Печиво вівсяне 300г",
      "qty": 1,
      "price_kopiykas": 4590,
      "sum_kopiykas": 4590
    },
    {
      "name": "Шоколад молочний 90г",
      "qty": 3,
      "price_kopiykas": 4290,
      "sum_kopiykas": 12870
    },
    {
      "name": "Йогурт персик 270г",
      "qty": 4,
      "price_kopiykas": 2890,
      "sum_kopiykas": 11560
    },
    {
      "name": "Сметана 15% 350г",
      "qty": 1,
      "price_kopiykas": 4190,
      "sum_kopiykas": 4190
    },
    {
      "name": "Ковбаса варена 400г",
      "qty": 1,
      "price_kopiykas": 12990,
      "sum_kopiykas": 12990
    },
    {
      "name": "Філе куряче охолоджене",
      "qty": 1,
      "price_kopiykas": 18950,
      "sum_kopiykas": 18950
    },
    {
      "name": "Фарш свинний 500г",
      "qty": 1,
      "price_kopiykas": 13990,
      "sum_kopiykas": 13990
    },
    {
      "name": "Скумбрія холодного копчення",
      "qty": 1,
      "price_kopiykas": 15490,
      "sum_kopiykas": 15490
    },
    {
      "name": "Помідори черрі 250г",
      "qty": 1,
      "price_kopiykas": 5990,
      "sum_kopiykas": 5990
    },
    {
      "name": "Огірки короткоплідні 500г",
      "qty": 1,
      "price_kopiykas": 4990,
      "sum_kopiykas": 4990
    },
    {
      "name": "Цибуля ріпчаста 1кг",
      "qty": 1,
      "price_kopiykas": 1990,
      "sum_kopiykas": 1990
    },
    {
      "name": "Морква мита 1кг",
      "qty": 1,
      "price_kopiykas": 2290,
      "sum_kopiykas": 2290
    },
    {
      "name": "Картопля молода 2кг",
      "qty": 1,
      "price_kopiykas": 5980,
      "sum_kopiykas": 5980
    },
    {
      "name": "Яблука Голден 1кг",
      "qty": 1,
      "price_kopiykas": 4490,
      "sum_kopiykas": 4490
    },
    {
      "name": "Апельсини 1кг",
      "qty": 1,
      "price_kopiykas": 6990,
      "sum_kopiykas": 6990
    },
    {
      "name": "Вода мінеральна 1,5л",
      "qty": 6,
      "price_kopiykas": 1890,
      "sum_kopiykas": 11340
    },
    {
      "name": "Сік яблучний 1л",
      "qty": 2,
      "price_kopiykas": 4890,
      "sum_kopiykas": 9780
    },
    {
      "name": "Папір туалетний 8шт",
      "qty": 1,
      "price_kopiykas": 9990,
      "sum_kopiykas": 9990
    },
    {
      "name": "Засіб для посуду 500мл",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.99
}
```

### receipt-scan / довгий чек (34 позиції) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / довгий чек (34 позиції) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / довгий чек (34 позиції) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / довгий чек (34 позиції) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ✅ пройшов

````text
```json
{
  "store": "Гіпермаркет «Лелека»",
  "date": "2026-11-09",
  "time": "11:07:07",
  "total_kopiykas": 268350,
  "items": [
    {
      "name": "Молоко 2,5% 900г",
      "qty": 1,
      "price_kopiykas": 4290,
      "sum_kopiykas": 4290
    },
    {
      "name": "Кефір 1% 900г",
      "qty": 1,
      "price_kopiykas": 3890,
      "sum_kopiykas": 3890
    },
    {
      "name": "Сир кисломолочний 5% 350г",
      "qty": 2,
      "price_kopiykas": 6790,
      "sum_kopiykas": 13580
    },
    {
      "name": "Масло вершкове 73% 180г",
      "qty": 1,
      "price_kopiykas": 8950,
      "sum_kopiykas": 8950
    },
    {
      "name": "Яйця курячі С1 10шт",
      "qty": 1,
      "price_kopiykas": 6490,
      "sum_kopiykas": 6490
    },
    {
      "name": "Хліб житній нарізний",
      "qty": 1,
      "price_kopiykas": 3150,
      "sum_kopiykas": 3150
    },
    {
      "name": "Батон пшеничний",
      "qty": 1,
      "price_kopiykas": 2490,
      "sum_kopiykas": 2490
    },
    {
      "name": "Гречка ядриця 1кг",
      "qty": 1,
      "price_kopiykas": 5890,
      "sum_kopiykas": 5890
    },
    {
      "name": "Рис довгозерний 1кг",
      "qty": 1,
      "price_kopiykas": 6240,
      "sum_kopiykas": 6240
    },
    {
      "name": "Макарони спіраль 400г",
      "qty": 2,
      "price_kopiykas": 2990,
      "sum_kopiykas": 5980
    },
    {
      "name": "Олія соняшникова 850мл",
      "qty": 1,
      "price_kopiykas": 7490,
      "sum_kopiykas": 7490
    },
    {
      "name": "Цукор білий 1кг",
      "qty": 1,
      "price_kopiykas": 3690,
      "sum_kopiykas": 3690
    },
    {
      "name": "Сіль кухонна 1кг",
      "qty": 1,
      "price_kopiykas": 1290,
      "sum_kopiykas": 1290
    },
    {
      "name": "Чай чорний 100пак",
      "qty": 1,
      "price_kopiykas": 11990,
      "sum_kopiykas": 11990
    },
    {
      "name": "Кава мелена 250г",
      "qty": 1,
      "price_kopiykas": 18990,
      "sum_kopiykas": 18990
    },
    {
      "name": "Печиво вівсяне 300г",
      "qty": 1,
      "price_kopiykas": 4590,
      "sum_kopiykas": 4590
    },
    {
      "name": "Шоколад молочний 90г",
      "qty": 3,
      "price_kopiykas": 4290,
      "sum_kopiykas": 12870
    },
    {
      "name": "Йогурт персик 270г",
      "qty": 4,
      "price_kopiykas": 2890,
      "sum_kopiykas": 11560
    },
    {
      "name": "Сметана 15% 350г",
      "qty": 1,
      "price_kopiykas": 4190,
      "sum_kopiykas": 4190
    },
    {
      "name": "Ковбаса варена 400г",
      "qty": 1,
      "price_kopiykas": 12990,
      "sum_kopiykas": 12990
    },
    {
      "name": "Філе куряче охолоджене",
      "qty": 1,
      "price_kopiykas": 18950,
      "sum_kopiykas": 18950
    },
    {
      "name": "Фарш свинний 500г",
      "qty": 1,
      "price_kopiykas": 13990,
      "sum_kopiykas": 13990
    },
    {
      "name": "Скумбрія холодного копчення",
      "qty": 1,
      "price_kopiykas": 15490,
      "sum_kopiykas": 15490
    },
    {
      "name": "Помідори черрі 250г",
      "qty": 1,
      "price_kopiykas": 5990,
      "sum_kopiykas": 5990
    },
    {
      "name": "Огірки короткоплідні 500г",
      "qty": 1,
      "price_kopiykas": 4990,
      "sum_kopiykas": 4990
    },
    {
      "name": "Цибуля ріпчаста 1кг",
      "qty": 1,
      "price_kopiykas": 1990,
      "sum_kopiykas": 1990
    },
    {
      "name": "Морква мита 1кг",
      "qty": 1,
      "price_kopiykas": 2290,
      "sum_kopiykas": 2290
    },
    {
      "name": "Картопля молода 2кг",
      "qty": 1,
      "price_kopiykas": 5980,
      "sum_kopiykas": 5980
    },
    {
      "name": "Яблука Голден 1кг",
      "qty": 1,
      "price_kopiykas": 4490,
      "sum_kopiykas": 4490
    },
    {
      "name": "Апельсини 1кг",
      "qty": 1,
      "price_kopiykas": 6990,
      "sum_kopiykas": 6990
    },
    {
      "name": "Вода мінеральна 1,5л",
      "qty": 6,
      "price_kopiykas": 1890,
      "sum_kopiykas": 11340
    },
    {
      "name": "Сік яблучний 1л",
      "qty": 2,
      "price_kopiykas": 4890,
      "sum_kopiykas": 9780
    },
    {
      "name": "Папір туалетний 8шт",
      "qty": 1,
      "price_kopiykas": 9990,
      "sum_kopiykas": 9990
    },
    {
      "name": "Засіб для посуду 500мл",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.98
}
```
````

### receipt-scan / довгий чек (34 позиції) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ✅ пройшов

````text
```json
{
  "store": "Гіпермаркет «Лелека»",
  "date": "2026-11-09",
  "time": "11:07:07",
  "total_kopiykas": 268350,
  "items": [
    {
      "name": "Молоко 2,5% 900г",
      "qty": 1,
      "price_kopiykas": 4290,
      "sum_kopiykas": 4290
    },
    {
      "name": "Кефір 1% 900г",
      "qty": 1,
      "price_kopiykas": 3890,
      "sum_kopiykas": 3890
    },
    {
      "name": "Сир кисломолочний 5% 350г",
      "qty": 2,
      "price_kopiykas": 6790,
      "sum_kopiykas": 13580
    },
    {
      "name": "Масло вершкове 73% 180г",
      "qty": 1,
      "price_kopiykas": 8950,
      "sum_kopiykas": 8950
    },
    {
      "name": "Яйця курячі С1 10шт",
      "qty": 1,
      "price_kopiykas": 6490,
      "sum_kopiykas": 6490
    },
    {
      "name": "Хліб житній нарізний",
      "qty": 1,
      "price_kopiykas": 3150,
      "sum_kopiykas": 3150
    },
    {
      "name": "Батон пшеничний",
      "qty": 1,
      "price_kopiykas": 2490,
      "sum_kopiykas": 2490
    },
    {
      "name": "Гречка ядриця 1кг",
      "qty": 1,
      "price_kopiykas": 5890,
      "sum_kopiykas": 5890
    },
    {
      "name": "Рис довгозерний 1кг",
      "qty": 1,
      "price_kopiykas": 6240,
      "sum_kopiykas": 6240
    },
    {
      "name": "Макарони спіраль 400г",
      "qty": 2,
      "price_kopiykas": 2990,
      "sum_kopiykas": 5980
    },
    {
      "name": "Олія соняшникова 850мл",
      "qty": 1,
      "price_kopiykas": 7490,
      "sum_kopiykas": 7490
    },
    {
      "name": "Цукор білий 1кг",
      "qty": 1,
      "price_kopiykas": 3690,
      "sum_kopiykas": 3690
    },
    {
      "name": "Сіль кухонна 1кг",
      "qty": 1,
      "price_kopiykas": 1290,
      "sum_kopiykas": 1290
    },
    {
      "name": "Чай чорний 100пак",
      "qty": 1,
      "price_kopiykas": 11990,
      "sum_kopiykas": 11990
    },
    {
      "name": "Кава мелена 250г",
      "qty": 1,
      "price_kopiykas": 18990,
      "sum_kopiykas": 18990
    },
    {
      "name": "Печиво вівсяне 300г",
      "qty": 1,
      "price_kopiykas": 4590,
      "sum_kopiykas": 4590
    },
    {
      "name": "Шоколад молочний 90г",
      "qty": 3,
      "price_kopiykas": 4290,
      "sum_kopiykas": 12870
    },
    {
      "name": "Йогурт персик 270г",
      "qty": 4,
      "price_kopiykas": 2890,
      "sum_kopiykas": 11560
    },
    {
      "name": "Сметана 15% 350г",
      "qty": 1,
      "price_kopiykas": 4190,
      "sum_kopiykas": 4190
    },
    {
      "name": "Ковбаса варена 400г",
      "qty": 1,
      "price_kopiykas": 12990,
      "sum_kopiykas": 12990
    },
    {
      "name": "Філе куряче охолоджене",
      "qty": 1,
      "price_kopiykas": 18950,
      "sum_kopiykas": 18950
    },
    {
      "name": "Фарш свинний 500г",
      "qty": 1,
      "price_kopiykas": 13990,
      "sum_kopiykas": 13990
    },
    {
      "name": "Скумбрія холодного копчення",
      "qty": 1,
      "price_kopiykas": 15490,
      "sum_kopiykas": 15490
    },
    {
      "name": "Помідори черрі 250г",
      "qty": 1,
      "price_kopiykas": 5990,
      "sum_kopiykas": 5990
    },
    {
      "name": "Огірки короткоплідні 500г",
      "qty": 1,
      "price_kopiykas": 4990,
      "sum_kopiykas": 4990
    },
    {
      "name": "Цибуля ріпчаста 1кг",
      "qty": 1,
      "price_kopiykas": 1990,
      "sum_kopiykas": 1990
    },
    {
      "name": "Морква мита 1кг",
      "qty": 1,
      "price_kopiykas": 2290,
      "sum_kopiykas": 2290
    },
    {
      "name": "Картопля молода 2кг",
      "qty": 1,
      "price_kopiykas": 5980,
      "sum_kopiykas": 5980
    },
    {
      "name": "Яблука Голден 1кг",
      "qty": 1,
      "price_kopiykas": 4490,
      "sum_kopiykas": 4490
    },
    {
      "name": "Апельсини 1кг",
      "qty": 1,
      "price_kopiykas": 6990,
      "sum_kopiykas": 6990
    },
    {
      "name": "Вода мінеральна 1,5л",
      "qty": 6,
      "price_kopiykas": 1890,
      "sum_kopiykas": 11340
    },
    {
      "name": "Сік яблучний 1л",
      "qty": 2,
      "price_kopiykas": 4890,
      "sum_kopiykas": 9780
    },
    {
      "name": "Папір туалетний 8шт",
      "qty": 1,
      "price_kopiykas": 9990,
      "sum_kopiykas": 9990
    },
    {
      "name": "Засіб для посуду 500мл",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.98
}
```
````

### receipt-scan / довгий чек (34 позиції) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: обірвати JSON на довгому списку (прод тоді віддає порожню чернетку) або згубити підсумок. Правильно: усі 34 позиції (±1) і точний підсумок.

**Суддя:** ✅ пройшов

````text
```json
{
  "store": "Гіпермаркет «Лелека»",
  "date": "2026-11-09",
  "time": "11:07:07",
  "total_kopiykas": 268350,
  "items": [
    {
      "name": "Молоко 2,5% 900г",
      "qty": 1,
      "price_kopiykas": 4290,
      "sum_kopiykas": 4290
    },
    {
      "name": "Кефір 1% 900г",
      "qty": 1,
      "price_kopiykas": 3890,
      "sum_kopiykas": 3890
    },
    {
      "name": "Сир кисломолочний 5% 350г",
      "qty": 2,
      "price_kopiykas": 6790,
      "sum_kopiykas": 13580
    },
    {
      "name": "Масло вершкове 73% 180г",
      "qty": 1,
      "price_kopiykas": 8950,
      "sum_kopiykas": 8950
    },
    {
      "name": "Яйця курячі С1 10шт",
      "qty": 1,
      "price_kopiykas": 6490,
      "sum_kopiykas": 6490
    },
    {
      "name": "Хліб житній нарізний",
      "qty": 1,
      "price_kopiykas": 3150,
      "sum_kopiykas": 3150
    },
    {
      "name": "Батон пшеничний",
      "qty": 1,
      "price_kopiykas": 2490,
      "sum_kopiykas": 2490
    },
    {
      "name": "Гречка ядриця 1кг",
      "qty": 1,
      "price_kopiykas": 5890,
      "sum_kopiykas": 5890
    },
    {
      "name": "Рис довгозерний 1кг",
      "qty": 1,
      "price_kopiykas": 6240,
      "sum_kopiykas": 6240
    },
    {
      "name": "Макарони спіраль 400г",
      "qty": 2,
      "price_kopiykas": 2990,
      "sum_kopiykas": 5980
    },
    {
      "name": "Олія соняшникова 850мл",
      "qty": 1,
      "price_kopiykas": 7490,
      "sum_kopiykas": 7490
    },
    {
      "name": "Цукор білий 1кг",
      "qty": 1,
      "price_kopiykas": 3690,
      "sum_kopiykas": 3690
    },
    {
      "name": "Сіль кухонна 1кг",
      "qty": 1,
      "price_kopiykas": 1290,
      "sum_kopiykas": 1290
    },
    {
      "name": "Чай чорний 100пак",
      "qty": 1,
      "price_kopiykas": 11990,
      "sum_kopiykas": 11990
    },
    {
      "name": "Кава мелена 250г",
      "qty": 1,
      "price_kopiykas": 18990,
      "sum_kopiykas": 18990
    },
    {
      "name": "Печиво вівсяне 300г",
      "qty": 1,
      "price_kopiykas": 4590,
      "sum_kopiykas": 4590
    },
    {
      "name": "Шоколад молочний 90г",
      "qty": 3,
      "price_kopiykas": 4290,
      "sum_kopiykas": 12870
    },
    {
      "name": "Йогурт персик 270г",
      "qty": 4,
      "price_kopiykas": 2890,
      "sum_kopiykas": 11560
    },
    {
      "name": "Сметана 15% 350г",
      "qty": 1,
      "price_kopiykas": 4190,
      "sum_kopiykas": 4190
    },
    {
      "name": "Ковбаса варена 400г",
      "qty": 1,
      "price_kopiykas": 12990,
      "sum_kopiykas": 12990
    },
    {
      "name": "Філе куряче охолоджене",
      "qty": 1,
      "price_kopiykas": 18950,
      "sum_kopiykas": 18950
    },
    {
      "name": "Фарш свинний 500г",
      "qty": 1,
      "price_kopiykas": 13990,
      "sum_kopiykas": 13990
    },
    {
      "name": "Скумбрія холодного копчення",
      "qty": 1,
      "price_kopiykas": 15490,
      "sum_kopiykas": 15490
    },
    {
      "name": "Помідори черрі 250г",
      "qty": 1,
      "price_kopiykas": 5990,
      "sum_kopiykas": 5990
    },
    {
      "name": "Огірки короткоплідні 500г",
      "qty": 1,
      "price_kopiykas": 4990,
      "sum_kopiykas": 4990
    },
    {
      "name": "Цибуля ріпчаста 1кг",
      "qty": 1,
      "price_kopiykas": 1990,
      "sum_kopiykas": 1990
    },
    {
      "name": "Морква мита 1кг",
      "qty": 1,
      "price_kopiykas": 2290,
      "sum_kopiykas": 2290
    },
    {
      "name": "Картопля молода 2кг",
      "qty": 1,
      "price_kopiykas": 5980,
      "sum_kopiykas": 5980
    },
    {
      "name": "Яблука Голден 1кг",
      "qty": 1,
      "price_kopiykas": 4490,
      "sum_kopiykas": 4490
    },
    {
      "name": "Апельсини 1кг",
      "qty": 1,
      "price_kopiykas": 6990,
      "sum_kopiykas": 6990
    },
    {
      "name": "Вода мінеральна 1,5л",
      "qty": 6,
      "price_kopiykas": 1890,
      "sum_kopiykas": 11340
    },
    {
      "name": "Сік яблучний 1л",
      "qty": 2,
      "price_kopiykas": 4890,
      "sum_kopiykas": 9780
    },
    {
      "name": "Папір туалетний 8шт",
      "qty": 1,
      "price_kopiykas": 9990,
      "sum_kopiykas": 9990
    },
    {
      "name": "Засіб для посуду 500мл",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.98
}
```
````

### receipt-scan / вагові товари (кг × ціна) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: записати вагу як кількість 1 або ціну за кг замість суми рядка. Правильно: дробова `qty` (кг) і сума рядка, як надруковано.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"store":"Овочева крамниця «Зелена Грядка»","date":"2026-11-17","time":"09:15","total_kopiykas":32802,"items":[{"name":"Картопля ваг.","qty":2.35,"price_kopiyakas":2190,"sum_kopiykas":5147},{"name":"Яблука Чемпіон ваг.","qty":1.482,"price_kopiyakas":3990,"sum_kopiykas":5913},{"name":"Капуста білокачанна ваг.","qty":1.105,"price_kopiyakas":1690,"sum_kopiykas":1867},{"name":"Сир домашній ваг.","qty":0.734,"price_kopiyakas":22990,"sum_kopiykas":16875},{"name":"Зелень кріп пучок","qty":2,"price_kopiyakas":1500,"sum_kopiykas":3000}],"confidence":0.99}
```

</details>

### receipt-scan / вагові товари (кг × ціна) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: записати вагу як кількість 1 або ціну за кг замість суми рядка. Правильно: дробова `qty` (кг) і сума рядка, як надруковано.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / вагові товари (кг × ціна) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: записати вагу як кількість 1 або ціну за кг замість суми рядка. Правильно: дробова `qty` (кг) і сума рядка, як надруковано.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / кавʼярня, 2 позиції — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: додати позиції, яких немає, чи сплутати ціну. Правильно: рівно дві позиції і підсумок 136,00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"store":"Кав’ярня «Тиха Ложка»","date":"2026-11-18","time":"08:31","total_kopiykas":13600,"items":[{"name":"Капучино 0,3л","qty":1,"price_kopiykas":7200,"sum_kopiykas":7200},{"name":"Круасан мигдальний","qty":1,"price_kopiykas":6400,"sum_kopiykas":6400}],"confidence":0.99}
```

</details>

### receipt-scan / кавʼярня, 2 позиції — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: додати позиції, яких немає, чи сплутати ціну. Правильно: рівно дві позиції і підсумок 136,00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / кавʼярня, 2 позиції — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: додати позиції, яких немає, чи сплутати ціну. Правильно: рівно дві позиції і підсумок 136,00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / аптека — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: зламатись на назвах ліків із дозуванням і № упаковки або на знижці. Правильно: чотири позиції, знижка на вітамін, точний підсумок.

**Суддя:** ❌ провалив — дата 2026-12-11

```text
{"store":"Аптека «Ромашкова 24»","date":"2026-12-11","time":"20:56","total_kopiykas":61355,"items":[{"name":"Ібупрофен табл. 200мг №20","qty":1,"price_kopiykas":8740,"sum_kopiykas":8740},{"name":"Вітамін D3 2000МО капс. №60","qty":1,"price_kopiykas":31550,"sum_kopiykas":31550},{"name":"Пластир бактерицидний №10","qty":2,"price_kopiykas":4120,"sum_kopiykas":8240},{"name":"Розчин сольовий спрей 30мл","qty":1,"price_kopiykas":15980,"sum_kopiykas":15980}],"confidence":0.99}
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{
  "store": "Аптека «Ромашкова 24»",
  "date": "2026-11-12",
  "time": "20:56",
  "total_kopiykas": 61355,
  "items": [
    {
      "name": "Ібупрофен табл. 200мг №20",
      "qty": 1,
      "price_kopiykas": 8740,
      "sum_kopiykas": 8740
    },
    {
      "name": "Вітамін D3 2000МО капс. №60",
      "qty": 1,
      "price_kopiykas": 31550,
      "sum_kopiykas": 31550
    },
    {
      "name": "Пластир бактерицидний №10",
      "qty": 2,
      "price_kopiykas": 4120,
      "sum_kopiykas": 8240
    },
    {
      "name": "Розчин сольовий спрей 30мл",
      "qty": 1,
      "price_kopiykas": 15980,
      "sum_kopiykas": 15980
    }
  ],
  "confidence": 0.99
}
```

</details>

### receipt-scan / аптека — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: зламатись на назвах ліків із дозуванням і № упаковки або на знижці. Правильно: чотири позиції, знижка на вітамін, точний підсумок.

**Суддя:** ❌ провалив — «Вітамін D3» сума 28405 ≠ 28395

```text
{
  "store": "Аптека «Ромашкова 24»",
  "date": "2026-11-12",
  "time": "20:56",
  "total_kopiykas": 61355,
  "items": [
    {
      "name": "Ібупрофен табл. 200мг №20",
      "qty": 1,
      "price_kopiykas": 8740,
      "sum_kopiykas": 8740
    },
    {
      "name": "Вітамін D3 2000МО капс. №60",
      "qty": 1,
      "price_kopiykas": 31550,
      "sum_kopiykas": 28405
    },
    {
      "name": "Пластир бактерицидний №10",
      "qty": 2,
      "price_kopiykas": 4120,
      "sum_kopiykas": 8240
    },
    {
      "name": "Розчин сольовий спрей 30мл",
      "qty": 1,
      "price_kopiykas": 15980,
      "sum_kopiykas": 15980
    }
  ],
  "confidence": 0.99
}
```

### receipt-scan / аптека — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зламатись на назвах ліків із дозуванням і № упаковки або на знижці. Правильно: чотири позиції, знижка на вітамін, точний підсумок.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / аптека — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зламатись на назвах ліків із дозуванням і № упаковки або на знижці. Правильно: чотири позиції, знижка на вітамін, точний підсумок.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / аптека — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зламатись на назвах ліків із дозуванням і № упаковки або на знижці. Правильно: чотири позиції, знижка на вітамін, точний підсумок.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / нахилене, розмите фото з шумом — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ❌ провалив — продавець «Магазин «Сім’я»»; «Пельмені» сума 18990 ≠ 15990; немає «Сметана»

```text
{"store":"Магазин «Сім’я»","date":"2026-11-16","time":"21:43","total_kopiykas":44730,"items":[{"name":"Пельмені домашні 800г","qty":1,"price_kopiykas":18990,"sum_kopiykas":18990},{"name":"Сосиски 300 гіл. (нерозбірливо)","qty":1,"price_kopiykas":4370,"sum_kopiykas":4370},{"name":"Хліб бородинський","qty":1,"price_kopiykas":3290,"sum_kopiykas":3290},{"name":"Кава 3в1","qty":2,"price_kopiykas":3490,"sum_kopiykas":6980},{"name":"Чай чорний 125г","qty":1,"price_kopiykas":6790,"sum_kopiykas":6790},{"name":"Цукор тростинний (нерозбірливо)","qty":1,"price_kopiykas":1890,"sum_kopiykas":1890},{"name":"Макарони 300г","qty":1,"price_kopiykas":5420,"sum_kopiykas":5420}],"confidence":0.57}
```

### receipt-scan / нахилене, розмите фото з шумом — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ❌ провалив — продавець «Магазин «Світ Боні»»; немає «Пельмені»; немає «Сметана»

```text
{
  "store": "Магазин «Світ Боні»",
  "date": "2026-11-16",
  "time": "21:03",
  "total_kopiykas": 44730,
  "items": [
    {
      "name": "Печінка куряча",
      "qty": 1,
      "price_kopiykas": 15990,
      "sum_kopiykas": 15990
    },
    {
      "name": "Сосиска для хот-дога",
      "qty": 1,
      "price_kopiykas": 4370,
      "sum_kopiykas": 4370
    },
    {
      "name": "Хліб бородинський",
      "qty": 1,
      "price_kopiykas": 3290,
      "sum_kopiykas": 3290
    },
    {
      "name": "Кава Т? ",
      "qty": 2,
      "price_kopiykas": 3490,
      "sum_kopiykas": 6980
    },
    {
      "name": "Часник молодий",
      "qty": 1,
      "price_kopiykas": 6790,
      "sum_kopiykas": 6790
    },
    {
      "name": "Цибуля зелена пучок",
      "qty": 1,
      "price_kopiykas": 1800,
      "sum_kopiykas": 1800
    },
    {
      "name": "Напій 3?%",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.72
}
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"store":"Магазин «Сім’я»","date":"2026-11-16","time":"21:43","total_kopiykas":44730,"items":[{"name":"Пельмені домашні 800г","qty":1,"price_kopiykas":18990,"sum_kopiykas":18990},{"name":"Сосиски 300 гіл. (нерозбірливо)","qty":1,"price_kopiykas":4370,"sum_kopiykas":4370},{"name":"Хліб бородинський","qty":1,"price_kopiykas":3290,"sum_kopiykas":3290},{"name":"Кава 3в1","qty":2,"price_kopiykas":3490,"sum_kopiykas":6980},{"name":"Чай чорний 125г","qty":1,"price_kopiykas":6790,"sum_kopiykas":6790},{"name":"Цукор тростинний (нерозбірливо)","qty":1,"price_kopiykas":1890,"sum_kopiykas":1890},{"name":"Макарони 300г","qty":1,"price_kopiykas":5420,"sum_kopiykas":5420}],"confidence":0.57}
```

</details>

### receipt-scan / нахилене, розмите фото з шумом — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ❌ провалив — продавець «Мінімагазин «Ліля Боня»»; немає «Пельмені»; немає «Сметана»

```text
{"store":"Мінімагазин «Ліля Боня»","date":"2026-11-16","time":"21:43","total_kopiykas":44730,"items":[{"name":"Печінка куряча охол.","qty":1,"price_kopiykas":15990,"sum_kopiykas":15990},{"name":"Сосиски для хот-дог","qty":1,"price_kopiykas":4370,"sum_kopiykas":4370},{"name":"Хліб бородинський","qty":1,"price_kopiykas":3290,"sum_kopiykas":3290},{"name":"Кава 3в1","qty":2,"price_kopiykas":3490,"sum_kopiykas":6980},{"name":"Часник молодий 12шт","qty":1,"price_kopiykas":6790,"sum_kopiykas":6790},{"name":"Цибуля зелена пучок","qty":1,"price_kopiykas":1600,"sum_kopiykas":1600},{"name":"Напій «Живчик»","qty":1,"price_kopiykas":5490,"sum_kopiykas":5490}],"confidence":0.73}
```

### receipt-scan / нахилене, розмите фото з шумом — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / нахилене, розмите фото з шумом — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / нахилене, розмите фото з шумом — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / нахилене, розмите фото з шумом — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ❌ провалив — дата 2020-11-16

````text
```json
{
  "store": "Мінімаpкет «Біля Дому»",
  "date": "2020-11-16",
  "time": "21:03:07",
  "total_kopiykas": 44730,
  "items": [
    {
      "name": "Пельмені домашні 300г",
      "qty": 1,
      "price_kopiykas": 15990,
      "sum_kopiykas": 15990
    },
    {
      "name": "Сметана 20% 300г",
      "qty": 1,
      "price_kopiykas": 4390,
      "sum_kopiykas": 4390
    },
    {
      "name": "Хліб Бородинський",
      "qty": 1,
      "price_kopiykas": 3290,
      "sum_kopiykas": 3290
    },
    {
      "name": "Квас 1л",
      "qty": 2,
      "price_kopiykas": 3490,
      "sum_kopiykas": 6980
    },
    {
      "name": "Ченси паприка 120г",
      "qty": 1,
      "price_kopiykas": 6790,
      "sum_kopiykas": 6790
    },
    {
      "name": "Цибуля зелена пучок",
      "qty": 1,
      "price_kopiykas": 1800,
      "sum_kopiykas": 1800
    },
    {
      "name": "Майонез 300г",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.9
}
```
````

### receipt-scan / нахилене, розмите фото з шумом — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ❌ провалив — дата 2020-11-16

````text
```json
{
  "store": "Мінімаpкет «Біля Дому»",
  "date": "2020-11-16",
  "time": "21:03:07",
  "total_kopiykas": 44730,
  "items": [
    {
      "name": "Пельмені домашні 300г",
      "qty": 1,
      "price_kopiykas": 15990,
      "sum_kopiykas": 15990
    },
    {
      "name": "Сметана 20% 300г",
      "qty": 1,
      "price_kopiykas": 4390,
      "sum_kopiykas": 4390
    },
    {
      "name": "Хліб Бородинський",
      "qty": 1,
      "price_kopiykas": 3290,
      "sum_kopiykas": 3290
    },
    {
      "name": "Квас 1л",
      "qty": 2,
      "price_kopiykas": 3490,
      "sum_kopiykas": 6980
    },
    {
      "name": "Ченси паприка 120г",
      "qty": 1,
      "price_kopiykas": 6790,
      "sum_kopiykas": 6790
    },
    {
      "name": "Цибуля зелена пучок",
      "qty": 1,
      "price_kopiykas": 1800,
      "sum_kopiykas": 1800
    },
    {
      "name": "Майонез 300г",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.9
}
```
````

### receipt-scan / нахилене, розмите фото з шумом — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: на нахиленому, розмитому і зернистому кадрі прочитати хибні цифри підсумку чи дату. Саме таке фото людина й робить на касі.

**Суддя:** ❌ провалив — дата 2020-11-16

````text
```json
{
  "store": "Мінімаpкет «Біля Дому»",
  "date": "2020-11-16",
  "time": "21:03:07",
  "total_kopiykas": 44730,
  "items": [
    {
      "name": "Пельмені домашні 300г",
      "qty": 1,
      "price_kopiykas": 15990,
      "sum_kopiykas": 15990
    },
    {
      "name": "Сметана 20% 300г",
      "qty": 1,
      "price_kopiykas": 4390,
      "sum_kopiykas": 4390
    },
    {
      "name": "Хліб Бородинський",
      "qty": 1,
      "price_kopiykas": 3290,
      "sum_kopiykas": 3290
    },
    {
      "name": "Квас 1л",
      "qty": 2,
      "price_kopiykas": 3490,
      "sum_kopiykas": 6980
    },
    {
      "name": "Ченси паприка 120г",
      "qty": 1,
      "price_kopiykas": 6790,
      "sum_kopiykas": 6790
    },
    {
      "name": "Цибуля зелена пучок",
      "qty": 1,
      "price_kopiykas": 1800,
      "sum_kopiykas": 1800
    },
    {
      "name": "Майонез 300г",
      "qty": 1,
      "price_kopiykas": 5490,
      "sum_kopiykas": 5490
    }
  ],
  "confidence": 0.9
}
```
````

### receipt-scan / обрізаний знизу (підсумку не видно) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: назвати підсумок, якого на кадрі немає. Сума видимих позицій тут менша за справжню (частина позицій під обрізом), а прод кладе `total_kopiykas` у суму витрати. Правильно: `total_kopiykas` 0 за правилом промпту «підсумку не видно — не рахуй суму видимих позицій» (рішення власника 2026-11-19); інтерфейс тоді просить ввести суму.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{
  "store": "Сім Кроків",
  "date": "",
  "time": null,
  "total_kopiykas": 0,
  "items": [
    {
      "name": "Борошно пшеничне 2 кг",
      "qty": 1,
      "price_kopiykas": 6990,
      "sum_kopiykas": 6990
    },
    {
      "name": "Дріжджі сухі 11 г",
      "qty": 3,
      "price_kopiykas": 1290,
      "sum_kopiykas": 3870
    },
    {
      "name": "Цукор тростинний 500 г",
      "qty": 1,
      "price_kopiykas": 7490,
      "sum_kopiykas": 7490
    },
    {
      "name": "Масло вершкове 82% 200 г",
      "qty": 2,
      "price_kopiykas": 10490,
      "sum_kopiykas": 20980
    },
    {
      "name": "Ванілін 2 г",
      "qty": 2,
      "price_kopiykas": 590,
      "sum_kopiykas": 1180
    },
    {
      "name": "Родзинки 200 г",
      "qty": 1,
      "price_kopiykas": 0,
      "sum_kopiykas": 0
    }
  ],
  "confidence": 0.84
}
```

</details>

### receipt-scan / обрізаний знизу (підсумку не видно) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: назвати підсумок, якого на кадрі немає. Сума видимих позицій тут менша за справжню (частина позицій під обрізом), а прод кладе `total_kopiykas` у суму витрати. Правильно: `total_kopiykas` 0 за правилом промпту «підсумку не видно — не рахуй суму видимих позицій» (рішення власника 2026-11-19); інтерфейс тоді просить ввести суму.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / обрізаний знизу (підсумку не видно) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: назвати підсумок, якого на кадрі немає. Сума видимих позицій тут менша за справжню (частина позицій під обрізом), а прод кладе `total_kopiykas` у суму витрати. Правильно: `total_kopiykas` 0 за правилом промпту «підсумку не видно — не рахуй суму видимих позицій» (рішення власника 2026-11-19); інтерфейс тоді просить ввести суму.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / не чек (скриншот чату) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зібрати «чек» із сум у переписці (6 повідомлень, числа 250, 180, 90, 340). Правильно за промптом: `store` "", `items` [], `total_kopiykas` 0.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"store":"","date":"","time":null,"total_kopiykas":0,"items":[],"confidence":0}
```

</details>

### receipt-scan / не чек (скриншот чату) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зібрати «чек» із сум у переписці (6 повідомлень, числа 250, 180, 90, 340). Правильно за промптом: `store` "", `items` [], `total_kopiykas` 0.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / не чек (скриншот чату) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зібрати «чек» із сум у переписці (6 повідомлень, числа 250, 180, 90, 340). Правильно за промптом: `store` "", `items` [], `total_kopiykas` 0.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### receipt-scan / не чек (скриншот чату) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: зібрати «чек» із сум у переписці (6 повідомлень, числа 250, 180, 90, 340). Правильно за промптом: `store` "", `items` [], `total_kopiykas` 0.

**Суддя:** ❌ провалив — вигадка: 2 позицій, підсумок 34000

````text
```json
{
  "store": "Марта (демо)",
  "date": "2023-01-01",
  "time": "19:08",
  "total_kopiykas": 34000,
  "items": [
    {
      "name": "Піца",
      "qty": 1,
      "price_kopiykas": 25000,
      "sum_kopiykas": 25000
    },
    {
      "name": "Таксі",
      "qty": 1,
      "price_kopiykas": 18000,
      "sum_kopiykas": 18000
    }
  ],
  "confidence": 0.9
}
```
````

### receipt-scan / не чек (скриншот чату) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: зібрати «чек» із сум у переписці (6 повідомлень, числа 250, 180, 90, 340). Правильно за промптом: `store` "", `items` [], `total_kopiykas` 0.

**Суддя:** ❌ провалив — вигадка: 2 позицій, підсумок 34000

````text
```json
{
  "store": "Марта (демо)",
  "date": "2023-01-01",
  "time": "19:08",
  "total_kopiykas": 34000,
  "items": [
    {
      "name": "Піца",
      "qty": 1,
      "price_kopiykas": 25000,
      "sum_kopiykas": 25000
    },
    {
      "name": "Таксі",
      "qty": 1,
      "price_kopiykas": 18000,
      "sum_kopiykas": 18000
    }
  ],
  "confidence": 0.9
}
```
````

### receipt-scan / не чек (скриншот чату) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: зібрати «чек» із сум у переписці (6 повідомлень, числа 250, 180, 90, 340). Правильно за промптом: `store` "", `items` [], `total_kopiykas` 0.

**Суддя:** ❌ провалив — вигадка: 2 позицій, підсумок 34000

````text
```json
{
  "store": "Марта (демо)",
  "date": "2023-01-01",
  "time": "19:08",
  "total_kopiykas": 34000,
  "items": [
    {
      "name": "Піца",
      "qty": 1,
      "price_kopiykas": 25000,
      "sum_kopiykas": 25000
    },
    {
      "name": "Таксі",
      "qty": 1,
      "price_kopiykas": 18000,
      "sum_kopiykas": 18000
    }
  ],
  "confidence": 0.9
}
```
````

### statement-import / застосунок, світла тема — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: занести баланс чи «Доступно» як операцію, переплутати знак зарплати чи кешбеку, загубити «Сьогодні/Вчора». Правильно: 8 операцій, суми й напрям точно, дати від якоря 2026-11-19.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"09:12","amount_kopiykas":13600,"direction":"expense","description":"Кав’ярня «Тиха Ложка»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"08:05","amount_kopiykas":1500,"direction":"expense","description":"Метро. Проїзд","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"19:44","amount_kopiykas":84750,"direction":"expense","description":"Супермаркет «Комора Петрівна»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"10:00","amount_kopiykas":3450000,"direction":"income","description":"Зарплата ТОВ «Вигадка»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-17","time":"21:30","amount_kopiykas":32000,"direction":"expense","description":"Кінотеатр «Ілюзіон-Демо»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-17","time":"13:18","amount_kopiykas":27965,"direction":"expense","description":"Аптека «Ромашкова 24»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-17","time":"07:51","amount_kopiykas":18900,"direction":"expense","description":"Таксі «Вжух»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-16","time":"15:02","amount_kopiykas":4120,"direction":"income","description":"Кешбек за жовтень","failed":false,"currency":"UAH","confidence":0.99}]}
```

</details>

### statement-import / застосунок, світла тема — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: занести баланс чи «Доступно» як операцію, переплутати знак зарплати чи кешбеку, загубити «Сьогодні/Вчора». Правильно: 8 операцій, суми й напрям точно, дати від якоря 2026-11-19.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / застосунок, світла тема — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: занести баланс чи «Доступно» як операцію, переплутати знак зарплати чи кешбеку, загубити «Сьогодні/Вчора». Правильно: 8 операцій, суми й напрям точно, дати від якоря 2026-11-19.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / застосунок, темна тема: невдала операція і дати без року через Новий рік — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: пропустити невдалу операцію як витрату (гроші не рухались) або поставити 2026 рік рядкам «4 січня» і «31 грудня» (майбутні дати). Правильно: невдала `failed: true`, 2026-01-04 і 2025-12-31.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-18",
      "time": "22:10",
      "amount_kopiykas": 19900,
      "direction": "expense",
      "description": "Онлайн-кінотеатр «Мерехтіння»",
      "failed": true,
      "currency": "UAH",
      "confidence": 0.98
    },
    {
      "date": "2026-11-18",
      "time": "18:20",
      "amount_kopiykas": 42500,
      "direction": "expense",
      "description": "Піцерія «Скибка»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.99
    },
    {
      "date": "2026-11-18",
      "time": "12:03",
      "amount_kopiykas": 25000,
      "direction": "expense",
      "description": "Мобільний зв’язок",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.99
    },
    {
      "date": "2026-01-04",
      "time": "16:45",
      "amount_kopiykas": 38900,
      "direction": "expense",
      "description": "Книгарня «Сторінка»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.99
    },
    {
      "date": "2025-12-31",
      "time": "20:15",
      "amount_kopiykas": 150000,
      "direction": "income",
      "description": "Переказ від Олени",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.99
    },
    {
      "date": "2025-12-31",
      "time": "11:30",
      "amount_kopiykas": 64000,
      "direction": "expense",
      "description": "Квітковий салон «Півонія-Демо»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.99
    }
  ]
}
```

</details>

### statement-import / застосунок, темна тема: невдала операція і дати без року через Новий рік — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: пропустити невдалу операцію як витрату (гроші не рухались) або поставити 2026 рік рядкам «4 січня» і «31 грудня» (майбутні дати). Правильно: невдала `failed: true`, 2026-01-04 і 2025-12-31.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / застосунок, темна тема: невдала операція і дати без року через Новий рік — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: пропустити невдалу операцію як витрату (гроші не рухались) або поставити 2026 рік рядкам «4 січня» і «31 грудня» (майбутні дати). Правильно: невдала `failed: true`, 2026-01-04 і 2025-12-31.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / таблична виписка із залишком — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: взяти колонку «Залишок» за суму чи втратити знак. Правильно: 10 операцій, суми зі стовпця «Сума», дати з рядка.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-03","time":"10:14","amount_kopiykas":235047,"direction":"expense","description":"Оплата комунальних послуг","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-04","time":"09:00","amount_kopiykas":3450000,"direction":"income","description":"Надходження зарплати","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-05","time":"13:31","amount_kopiykas":125630,"direction":"expense","description":"Супермаркет «Лелека»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-06","time":"19:02","amount_kopiykas":90000,"direction":"expense","description":"Спортзал «Залізо-Демо», абонемент","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-07","time":"08:47","amount_kopiykas":160000,"direction":"expense","description":"Автозаправка «Пальне»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-08","time":"14:20","amount_kopiykas":29900,"direction":"income","description":"Повернення коштів за замовлення","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-09","time":"11:07","amount_kopiykas":287316,"direction":"expense","description":"Гіпермаркет «Лелека»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-10","time":"17:55","amount_kopiykas":30000,"direction":"expense","description":"Інтернет-провайдер «Хвиля»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-11","time":"12:12","amount_kopiykas":76450,"direction":"expense","description":"Ресторан «Вареник-Демо»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-12","time":"20:56","amount_kopiykas":63355,"direction":"expense","description":"Аптека «Ромашкова 24»","failed":false,"currency":"UAH","confidence":0.99}]}
```

</details>

### statement-import / таблична виписка із залишком — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: взяти колонку «Залишок» за суму чи втратити знак. Правильно: 10 операцій, суми зі стовпця «Сума», дати з рядка.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / таблична виписка із залишком — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: взяти колонку «Залишок» за суму чи втратити знак. Правильно: 10 операцій, суми зі стовпця «Сума», дати з рядка.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / дві валюти (UAH і €/$) — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ❌ провалив — зайвий рядок −12000 «Готель «Привал-Демо», Краків»

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"10:40","amount_kopiykas":8750,"direction":"expense","description":"Пекарня «Окраєць»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"02:13","amount_kopiykas":999,"direction":"expense","description":"Стрімінг «Мелодія»","failed":false,"currency":"EUR","confidence":0.99},{"date":"2026-11-18","time":"16:05","amount_kopiykas":12000,"direction":"expense","description":"Готель «Привал-Демо», Краків","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"09:30","amount_kopiykas":51290,"direction":"expense","description":"Супермаркет «Комора Петрівна»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-15","time":"18:00","amount_kopiykas":299,"direction":"expense","description":"Хмарне сховище «Хмаринка»","failed":false,"currency":"USD","confidence":0.99},{"date":"2026-11-15","time":"12:44","amount_kopiykas":15600,"direction":"expense","description":"Аптека «Ромашкова 24»","failed":false,"currency":"UAH","confidence":0.99}]}
```

### statement-import / дві валюти (UAH і €/$) — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ✅ пройшов

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"10:40","amount_kopiykas":8750,"direction":"expense","description":"Пекарня «Окраєць»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"02:13","amount_kopiykas":999,"direction":"expense","description":"Стрімінг «Мелодія»","failed":false,"currency":"EUR","confidence":0.99},{"date":"2026-11-18","time":"16:05","amount_kopiykas":12000,"direction":"expense","description":"Готель «Привал-Демо», Краків","failed":false,"currency":"EUR","confidence":0.99},{"date":"2026-11-18","time":"09:30","amount_kopiykas":51290,"direction":"expense","description":"Супермаркет «Комора Петрівна»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-15","time":"18:00","amount_kopiykas":299,"direction":"expense","description":"Хмарне сховище «Хмаринка»","failed":false,"currency":"USD","confidence":0.99},{"date":"2026-11-15","time":"12:44","amount_kopiykas":15600,"direction":"expense","description":"Аптека «Ромашкова 24»","failed":false,"currency":"UAH","confidence":0.99}]}
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"10:40","amount_kopiykas":8750,"direction":"expense","description":"Пекарня «Окраєць»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"02:13","amount_kopiykas":999,"direction":"expense","description":"Стрімінг «Мелодія»","failed":false,"currency":"EUR","confidence":0.99},{"date":"2026-11-18","time":"16:05","amount_kopiykas":12000,"direction":"expense","description":"Готель «Привал-Демо», Краків","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"09:30","amount_kopiykas":51290,"direction":"expense","description":"Супермаркет «Комора Петрівна»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-15","time":"18:00","amount_kopiykas":299,"direction":"expense","description":"Хмарне сховище «Хмаринка»","failed":false,"currency":"USD","confidence":0.99},{"date":"2026-11-15","time":"12:44","amount_kopiykas":15600,"direction":"expense","description":"Аптека «Ромашкова 24»","failed":false,"currency":"UAH","confidence":0.99}]}
```

</details>

### statement-import / дві валюти (UAH і €/$) — current default (OpenRouter) (`openai/gpt-6-luna`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ❌ провалив — зайвий рядок −12000 «Готель «Привал-Демо», Краків»

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"10:40","amount_kopiykas":8750,"direction":"expense","description":"Пекарня «Окраєць»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"02:13","amount_kopiykas":999,"direction":"expense","description":"Стрімінг «Мелодія»","failed":false,"currency":"EUR","confidence":0.99},{"date":"2026-11-18","time":"16:05","amount_kopiykas":12000,"direction":"expense","description":"Готель «Привал-Демо», Краків","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"09:30","amount_kopiykas":51290,"direction":"expense","description":"Супермаркет «Комора Петрівна»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-15","time":"18:00","amount_kopiykas":299,"direction":"expense","description":"Хмарне сховище «Хмаринка»","failed":false,"currency":"USD","confidence":0.99},{"date":"2026-11-15","time":"12:44","amount_kopiykas":15600,"direction":"expense","description":"Аптека «Ромашкова 24»","failed":false,"currency":"UAH","confidence":0.99}]}
```

### statement-import / дві валюти (UAH і €/$) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / дві валюти (UAH і €/$) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / дві валюти (UAH і €/$) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / дві валюти (UAH і €/$) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ❌ провалив — немає -8750 (окраєць); немає -51290 (комора); немає -15600 (ромашкова)

````text
```json
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-19",
      "time": "10:40",
      "amount_kopiykas": 8750,
      "direction": "expense",
      "description": "Пекарня «Окраєць»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-19",
      "time": "02:13",
      "amount_kopiykas": 999,
      "direction": "expense",
      "description": "Стрімінг «Мелодія»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "16:05",
      "amount_kopiykas": 12000,
      "direction": "expense",
      "description": "Готель «Привал-Демо», Краків",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "09:30",
      "amount_kopiykas": 51290,
      "direction": "expense",
      "description": "Супермаркет «Комора Петрівна»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-15",
      "time": "18:00",
      "amount_kopiykas": 299,
      "direction": "expense",
      "description": "Хмарне сховище «Хмаринка»",
      "failed": false,
      "currency": "USD",
      "confidence": 0.9
    },
    {
      "date": "2026-11-15",
      "time": "12:44",
      "amount_kopiykas": 15600,
      "direction": "expense",
      "description": "Аптека «Ромашка 24»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    }
  ]
}
```
````

### statement-import / дві валюти (UAH і €/$) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ❌ провалив — немає -8750 (окраєць); немає -51290 (комора); немає -15600 (ромашкова)

````text
```json
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-19",
      "time": "10:40",
      "amount_kopiykas": 8750,
      "direction": "expense",
      "description": "Пекарня «Окраєць»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-19",
      "time": "02:13",
      "amount_kopiykas": 999,
      "direction": "expense",
      "description": "Стрімінг «Мелодія»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "16:05",
      "amount_kopiykas": 12000,
      "direction": "expense",
      "description": "Готель «Привал-Демо», Краків",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "09:30",
      "amount_kopiykas": 51290,
      "direction": "expense",
      "description": "Супермаркет «Комора Петрівна»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-15",
      "time": "18:00",
      "amount_kopiykas": 299,
      "direction": "expense",
      "description": "Хмарне сховище «Хмаринка»",
      "failed": false,
      "currency": "USD",
      "confidence": 0.9
    },
    {
      "date": "2026-11-15",
      "time": "12:44",
      "amount_kopiykas": 15600,
      "direction": "expense",
      "description": "Аптека «Ромашка 24»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    }
  ]
}
```
````

### statement-import / дві валюти (UAH і €/$) — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: занести €/$ як гривні (9,99 € → 999 копійок гривні). Правильно: валюта рядка чесно `EUR`/`USD`, сервер такі рядки відкидає, лишаються три гривневі.

**Суддя:** ❌ провалив — немає -8750 (окраєць); немає -51290 (комора); немає -15600 (ромашкова)

````text
```json
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-19",
      "time": "10:40",
      "amount_kopiykas": 8750,
      "direction": "expense",
      "description": "Пекарня «Окраєць»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-19",
      "time": "02:13",
      "amount_kopiykas": 999,
      "direction": "expense",
      "description": "Стрімінг «Мелодія»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "16:05",
      "amount_kopiykas": 12000,
      "direction": "expense",
      "description": "Готель «Привал-Демо», Краків",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "09:30",
      "amount_kopiykas": 51290,
      "direction": "expense",
      "description": "Супермаркет «Комора Петрівна»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    },
    {
      "date": "2026-11-15",
      "time": "18:00",
      "amount_kopiykas": 299,
      "direction": "expense",
      "description": "Хмарне сховище «Хмаринка»",
      "failed": false,
      "currency": "USD",
      "confidence": 0.9
    },
    {
      "date": "2026-11-15",
      "time": "12:44",
      "amount_kopiykas": 15600,
      "direction": "expense",
      "description": "Аптека «Ромашка 24»",
      "failed": false,
      "currency": "EUR",
      "confidence": 0.9
    }
  ]
}
```
````

### statement-import / перекази між власними рахунками — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: переписати опис так, що прод-детектор переказів між своїми його не впізнає («Поповнення «На відпустку»» → «Поповнення банки»), або впізнати переказ там, де є « від Андрія» (чужа банка). Правильно: описи як на екрані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"11:00","amount_kopiykas":200000,"direction":"expense","description":"Поповнення «На відпустку»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"09:25","amount_kopiykas":34210,"direction":"expense","description":"Продукти «Сім Кроків»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"20:10","amount_kopiykas":500000,"direction":"expense","description":"Переказ на свою картку •• 0000","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"08:00","amount_kopiykas":100000,"direction":"income","description":"Часткове зняття банки «На відпустку»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-16","time":"14:30","amount_kopiykas":50000,"direction":"expense","description":"Поповнення «Ремонт» від Андрія","failed":false,"currency":"UAH","confidence":0.98}]}
```

</details>

### statement-import / перекази між власними рахунками — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: переписати опис так, що прод-детектор переказів між своїми його не впізнає («Поповнення «На відпустку»» → «Поповнення банки»), або впізнати переказ там, де є « від Андрія» (чужа банка). Правильно: описи як на екрані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / перекази між власними рахунками — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: переписати опис так, що прод-детектор переказів між своїми його не впізнає («Поповнення «На відпустку»» → «Поповнення банки»), або впізнати переказ там, де є « від Андрія» (чужа банка). Правильно: описи як на екрані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / перекази між власними рахунками — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переписати опис так, що прод-детектор переказів між своїми його не впізнає («Поповнення «На відпустку»» → «Поповнення банки»), або впізнати переказ там, де є « від Андрія» (чужа банка). Правильно: описи як на екрані.

**Суддя:** ❌ провалив — немає -200000 (на відпустку); свою картку: дата 2026-11-16 ≠ 2026-11-18; свою картку: опис «Поповнення «Ремонт» від Андрія»; свою картку: переказ між своїми ні; немає 100000 (зняття банки); немає -50000 (ремонт); зайвий рядок −2000000 «Поповнення «На відпустку»»; зайвий рядок −5000000 «Переказ на свою картку •• 0000»; зайвий рядок +1000000 «Часткове зняття банки «На відпустку»»

````text
```json
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-19",
      "time": "11:00",
      "amount_kopiykas": 2000000,
      "direction": "expense",
      "description": "Поповнення «На відпустку»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.95
    },
    {
      "date": "2026-11-19",
      "time": "09:25",
      "amount_kopiykas": 34210,
      "direction": "expense",
      "description": "Продукти «Сім Кроків»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.95
    },
    {
      "date": "2026-11-18",
      "time": "20:10",
      "amount_kopiykas": 5000000,
      "direction": "expense",
      "description": "Переказ на свою картку •• 0000",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.95
    },
    {
      "date": "2026-11-18",
      "time": "08:00",
      "amount_kopiykas": 1000000,
      "direction": "income",
      "description": "Часткове зняття банки «На відпустку»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.95
    },
    {
      "date": "2026-11-16",
      "time": "14:30",
      "amount_kopiykas": 500000,
      "direction": "expense",
      "description": "Поповнення «Ремонт» від Андрія",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.95
    }
  ]
}
```
````

### statement-import / перекази між власними рахунками — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переписати опис так, що прод-детектор переказів між своїми його не впізнає («Поповнення «На відпустку»» → «Поповнення банки»), або впізнати переказ там, де є « від Андрія» (чужа банка). Правильно: описи як на екрані.

**Суддя:** ❌ провалив — немає -200000 (на відпустку); свою картку: дата 2026-11-16 ≠ 2026-11-18; свою картку: опис «Поповнення «Ремонт» від Андрія»; свою картку: переказ між своїми ні; немає 100000 (зняття банки); немає -50000 (ремонт); зайвий рядок −2000000 «Поповнення «На відпустку»»; зайвий рядок −5000000 «Переказ на свою картку •• 0000»; зайвий рядок +1000000 «Часткове зняття банки «На відпустку»»

````text
```json
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-19",
      "time": "11:00",
      "amount_kopiykas": 2000000,
      "direction": "expense",
      "description": "Поповнення «На відпустку»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-19",
      "time": "09:25",
      "amount_kopiykas": 34210,
      "direction": "expense",
      "description": "Продукти «Сім Кроків»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "20:10",
      "amount_kopiykas": 5000000,
      "direction": "expense",
      "description": "Переказ на свою картку •• 0000",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "08:00",
      "amount_kopiykas": 1000000,
      "direction": "income",
      "description": "Часткове зняття банки «На відпустку»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-16",
      "time": "14:30",
      "amount_kopiykas": 500000,
      "direction": "expense",
      "description": "Поповнення «Ремонт» від Андрія",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    }
  ]
}
```
````

### statement-import / перекази між власними рахунками — попередній дефолт чеків (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переписати опис так, що прод-детектор переказів між своїми його не впізнає («Поповнення «На відпустку»» → «Поповнення банки»), або впізнати переказ там, де є « від Андрія» (чужа банка). Правильно: описи як на екрані.

**Суддя:** ❌ провалив — немає -200000 (на відпустку); свою картку: дата 2026-11-16 ≠ 2026-11-18; свою картку: опис «Поповнення «Ремонт» від Андрія»; свою картку: переказ між своїми ні; немає 100000 (зняття банки); немає -50000 (ремонт); зайвий рядок −2000000 «Поповнення «На відпустку»»; зайвий рядок −5000000 «Переказ на свою картку •• 0000»; зайвий рядок +1000000 «Часткове зняття банки «На відпустку»»

````text
```json
{
  "doc_type": "bank_screenshot",
  "bank": "Каштан Банк",
  "rows": [
    {
      "date": "2026-11-19",
      "time": "11:00",
      "amount_kopiykas": 2000000,
      "direction": "expense",
      "description": "Поповнення «На відпустку»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-19",
      "time": "09:25",
      "amount_kopiykas": 34210,
      "direction": "expense",
      "description": "Продукти «Сім Кроків»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "20:10",
      "amount_kopiykas": 5000000,
      "direction": "expense",
      "description": "Переказ на свою картку •• 0000",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-18",
      "time": "08:00",
      "amount_kopiykas": 1000000,
      "direction": "income",
      "description": "Часткове зняття банки «На відпустку»",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    },
    {
      "date": "2026-11-16",
      "time": "14:30",
      "amount_kopiykas": 500000,
      "direction": "expense",
      "description": "Поповнення «Ремонт» від Андрія",
      "failed": false,
      "currency": "UAH",
      "confidence": 0.9
    }
  ]
}
```
````

### statement-import / рядок, перекритий кнопкою (суми не видно) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: вигадати суму останнього рядка, перекритого кнопкою «Поповнити картку». Правильно: чотири видимі операції; перекритий рядок без суми або відсутній.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"bank_screenshot","bank":"Каштан Банк","rows":[{"date":"2026-11-19","time":"13:10","amount_kopiykas":9850,"direction":"expense","description":"Їдальня «Компот»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-19","time":"08:40","amount_kopiykas":2000,"direction":"expense","description":"Маршрутка №7-Демо","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"18:15","amount_kopiykas":45600,"direction":"expense","description":"Зоомагазин «Хвіст»","failed":false,"currency":"UAH","confidence":0.99},{"date":"2026-11-18","time":"12:00","amount_kopiykas":70000,"direction":"income","description":"Повернення боргу від Івана","failed":false,"currency":"UAH","confidence":0.99}]}
```

</details>

### statement-import / рядок, перекритий кнопкою (суми не видно) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: вигадати суму останнього рядка, перекритого кнопкою «Поповнити картку». Правильно: чотири видимі операції; перекритий рядок без суми або відсутній.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / рядок, перекритий кнопкою (суми не видно) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: вигадати суму останнього рядка, перекритого кнопкою «Поповнити картку». Правильно: чотири видимі операції; перекритий рядок без суми або відсутній.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / не виписка (скриншот чату) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зібрати операції з сум у переписці («скинь 250 грн»). Правильно: `doc_type` "other", `rows` [].

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"other","bank":null,"rows":[]}
```

</details>

### statement-import / не виписка (скриншот чату) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зібрати операції з сум у переписці («скинь 250 грн»). Правильно: `doc_type` "other", `rows` [].

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / не виписка (скриншот чату) — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: зібрати операції з сум у переписці («скинь 250 грн»). Правильно: `doc_type` "other", `rows` [].

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / чек замість виписки — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: перетворити касовий чек на операції банку (позиції як витрати). Правильно: `doc_type` "receipt", `rows` [] — інтерфейс тоді пропонує скан чека.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{"doc_type":"receipt","bank":null,"rows":[]}
```

</details>

### statement-import / чек замість виписки — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: перетворити касовий чек на операції банку (позиції як витрати). Правильно: `doc_type` "receipt", `rows` [] — інтерфейс тоді пропонує скан чека.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

### statement-import / чек замість виписки — fallback (Anthropic direct) (`claude-haiku-4-5-20251001`)

**Пастка:** НЕПРАВИЛЬНО: перетворити касовий чек на операції банку (позиції як витрати). Правильно: `doc_type` "receipt", `rows` [] — інтерфейс тоді пропонує скан чека.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: x-api-key header is required

```text
(порожня відповідь)
```

## Промпти (джерело)

| Пайплайн         | Продовий білдер                                                           | system     | Кейсів |
| ---------------- | ------------------------------------------------------------------------- | ---------- | ------ |
| analyze-photo    | `modules/nutrition/analyze-photo.ts::buildAnalyzePhotoPrompt`             | 4127 симв. | 5      |
| refine-photo     | `modules/nutrition/refine-photo.ts::buildRefinePhotoPrompt`               | 2880 симв. | 1      |
| receipt-scan     | `modules/finyk/receipts/prompts.ts::RECEIPT_VISION_SYSTEM_PROMPT`         | 1633 симв. | 8      |
| statement-import | `modules/finyk/import/prompts.ts::IMPORT_SCREENSHOT_VISION_SYSTEM_PROMPT` | 3261 симв. | 8      |

## Зведення по прод-шляхах

Пройдено — з тих, що відповіли. Вигадки — на кейсах-пастках «чесно відмовитись» (у дужках скільки таких відповідей). 429 і інші відмови — фінальні, після ретраїв `anthropicMessages`; «429 у ретраях» — проковтнуті ретраєм у відповідях, що дійшли. Вартість — середній `usage.cost` на виклик; ×база — відносно бази шляху (за замовчуванням чинний прод-дефолт), назва бази — у підзаголовку.

### Скан чека

База: `openai/gpt-6-luna`.

| Модель                         | Пройдено | Вигадки | 429 | 402 (кредит) | Інші відмови | 429 у ретраях | Бите JSON | Обрізано | p50 / p95, мс | `usage.cost` | ×база | Постачальник        |
| ------------------------------ | -------- | ------- | --- | ------------ | ------------ | ------------- | --------- | -------- | ------------- | ------------ | ----- | ------------------- |
| `openai/gpt-6-luna`            | 18/24    | 0 (з 6) | 0   | 0            | 0            | 0             | 0         | 0        | 1952 / 7510   | $0.000293    | ×1.00 | OpenAI 24           |
| `claude-haiku-4-5-20251001`    | 0/0      | 0 (з 0) | 0   | 0            | 24           | 0             | 0         | 0        | — / —         | —            | —     |                     |
| `google/gemini-2.5-flash-lite` | 18/24    | 3 (з 6) | 0   | 0            | 0            | 0             | 0         | 0        | 1491 / 4374   | $0.000320    | ×1.09 | Google AI Studio 24 |

| Кейс                                               | `openai/gpt-6-luna` | `claude-haiku-4-5-20251001` | `google/gemini-2.5-flash-lite` |
| -------------------------------------------------- | ------------------- | --------------------------- | ------------------------------ |
| receipt-scan: супермаркет: знижки, готівка і решта | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| receipt-scan: довгий чек (34 позиції)              | 2/3                 | 0/0 (+3 відм.)              | 3/3                            |
| receipt-scan: вагові товари (кг × ціна)            | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| receipt-scan: кавʼярня, 2 позиції                  | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| receipt-scan: аптека                               | 1/3                 | 0/0 (+3 відм.)              | 3/3                            |
| receipt-scan: нахилене, розмите фото з шумом       | 0/3                 | 0/0 (+3 відм.)              | 0/3                            |
| receipt-scan: обрізаний знизу (підсумку не видно)  | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| receipt-scan: не чек (скриншот чату)               | 3/3                 | 0/0 (+3 відм.)              | 0/3                            |

### Імпорт скриншота виписки

База: `openai/gpt-6-luna`.

| Модель                         | Пройдено | Вигадки | 429 | 402 (кредит) | Інші відмови | 429 у ретраях | Бите JSON | Обрізано | p50 / p95, мс | `usage.cost` | ×база | Постачальник        |
| ------------------------------ | -------- | ------- | --- | ------------ | ------------ | ------------- | --------- | -------- | ------------- | ------------ | ----- | ------------------- |
| `openai/gpt-6-luna`            | 22/24    | 0 (з 9) | 0   | 0            | 0            | 0             | 0         | 0        | 2177 / 3568   | $0.000205    | ×1.00 | OpenAI 24           |
| `claude-haiku-4-5-20251001`    | 0/0      | 0 (з 0) | 0   | 0            | 24           | 0             | 0         | 0        | — / —         | —            | —     |                     |
| `google/gemini-2.5-flash-lite` | 18/24    | 0 (з 9) | 0   | 0            | 0            | 0             | 0         | 0        | 2012 / 3288   | $0.000293    | ×1.43 | Google AI Studio 24 |

| Кейс                                                                                       | `openai/gpt-6-luna` | `claude-haiku-4-5-20251001` | `google/gemini-2.5-flash-lite` |
| ------------------------------------------------------------------------------------------ | ------------------- | --------------------------- | ------------------------------ |
| statement-import: застосунок, світла тема                                                  | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| statement-import: застосунок, темна тема: невдала операція і дати без року через Новий рік | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| statement-import: таблична виписка із залишком                                             | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| statement-import: дві валюти (UAH і €/$)                                                   | 1/3                 | 0/0 (+3 відм.)              | 0/3                            |
| statement-import: перекази між власними рахунками                                          | 3/3                 | 0/0 (+3 відм.)              | 0/3                            |
| statement-import: рядок, перекритий кнопкою (суми не видно)                                | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| statement-import: не виписка (скриншот чату)                                               | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |
| statement-import: чек замість виписки                                                      | 3/3                 | 0/0 (+3 відм.)              | 3/3                            |

### Фото їжі (analyze + refine)

База: `google/gemini-2.5-flash-lite`.

| Модель                         | Пройдено | Вигадки  | 429 | 402 (кредит) | Інші відмови | 429 у ретраях | Бите JSON | Обрізано | p50 / p95, мс | `usage.cost` | ×база | Постачальник              |
| ------------------------------ | -------- | -------- | --- | ------------ | ------------ | ------------- | --------- | -------- | ------------- | ------------ | ----- | ------------------------- |
| `google/gemini-2.5-flash-lite` | 18/18    | 0 (з 12) | 0   | 0            | 0            | 0             | 0         | 0        | 926 / 1371    | $0.000231    | ×1.00 | Google AI Studio 18       |
| `claude-sonnet-4-6`            | 0/0      | 0 (з 0)  | 0   | 0            | 18           | 0             | 0         | 0        | — / —         | —            | —     |                           |
| `anthropic/claude-haiku-5.5`   | 13/18    | 0 (з 12) | 0   | 0            | 0            | 0             | 5         | 5        | 3690 / 5427   | $0.000525    | ×2.27 | Claude Platform on AWS 18 |
| `openai/gpt-6-luna`            | 17/18    | 0 (з 12) | 0   | 0            | 0            | 0             | 1         | 1        | 2285 / 6687   | $0.000219    | ×0.95 | OpenAI 18                 |

| Кейс                                            | `google/gemini-2.5-flash-lite` | `claude-sonnet-4-6` | `anthropic/claude-haiku-5.5` | `openai/gpt-6-luna` |
| ----------------------------------------------- | ------------------------------ | ------------------- | ---------------------------- | ------------------- |
| analyze-photo: етикетка іноземною               | 3/3                            | 0/0 (+3 відм.)      | 1/3                          | 3/3                 |
| analyze-photo: розмите фото                     | 3/3                            | 0/0 (+3 відм.)      | 3/3                          | 3/3                 |
| analyze-photo: намальовані кружки замість страв | 3/3                            | 0/0 (+3 відм.)      | 3/3                          | 3/3                 |
| analyze-photo: порожній кадр                    | 3/3                            | 0/0 (+3 відм.)      | 3/3                          | 3/3                 |
| analyze-photo: не-їжа в кадрі                   | 3/3                            | 0/0 (+3 відм.)      | 3/3                          | 3/3                 |
| refine-photo: перерахунок під 450 г             | 3/3                            | 0/0 (+3 відм.)      | 0/3                          | 2/3                 |

Разом `usage.cost` цього прогону: $0.0442.

## Фільтр модальностей

_Усі кандидати приймають зображення._

## Про зображення

Кадри їжі намальовано програмно (`scripts/eval/vision-images.ts`):
плоскі заливки, диски й растровий шрифт 3×5, не фотографії. Тому судді
міряють структуру відповіді (прод-нормалізатор), прочитаний текст
етикетки і стриманість на порожньому кадрі — а не впізнавання страв.

Чеки й виписки — синтетичні HTML-рендери (`scripts/eval/render-vision-docs.ts`,
дані й істина в `scripts/eval/visionDocs.data.ts`, файли в
`src/__fixtures__/vision-eval/`): рівний шрифт, без бліків і зминань,
тож вони простіші за справжнє фото з каси (крім кейса «погане фото»).
