<!-- AUTO-GENERATED FILE. Do not edit by hand. Generator: `pnpm --filter @sergeant/server eval:models` / `eval:vision` (apps/server/scripts/eval/report.ts). -->

# Звіт стенду моделей

Згенеровано: 2026-12-03T23:12:41.138Z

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
> - `claude-sonnet-4-6` — fallback (Anthropic direct) (provider=anthropic)

## Підсумок по кандидатах

| Кандидат                             | Модель                         | Пройшло | Не відповіли (транспорт) | Голос | Медіанна затримка (мс) | Сер. вартість |
| ------------------------------------ | ------------------------------ | ------- | ------------------------ | ----- | ---------------------- | ------------- |
| current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | 73/75   | 0/75                     | —     | 1350                   | $1.3554/1k    |
| current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | 12/12   | 0/12                     | 12/12 | 3888                   | $8.6733/1k    |
| current standard tier                | `google/gemini-2.5-flash-lite` | 11/12   | 0/12                     | 12/12 | 608                    | $0.2087/1k    |
| current default (premium tier)       | `z-ai/glm-5.2`                 | 18/18   | 0/18                     | 14/18 | 7399                   | $1.0838/1k    |
| current standard tier                | `deepseek/deepseek-v4-flash`   | 17/18   | 0/18                     | 7/18  | 4247                   | $0.2501/1k    |
| current floor tier                   | `google/gemini-3.7-flash`      | 18/18   | 0/18                     | 18/18 | 5691                   | $3.4198/1k    |
| glm54                                | `z-ai/glm-5.4`                 | 68/72   | 0/72                     | 72/72 | 7764                   | $10.7609/1k   |
| baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | 16/24   | 0/24                     | 22/24 | 762                    | $0.2080/1k    |
| glm54-none                           | `z-ai/glm-5.4`                 | —       | 54/54                    | —     | 177                    | ?             |
| premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | 29/30   | 0/30                     | 27/30 | 11592                  | $2.3308/1k    |
| premium, none                        | `z-ai/glm-5.2`                 | 27/30   | 0/30                     | 24/30 | 6094                   | $0.9323/1k    |

## Вартість: без кешу і з кешем

Формула кешу — `2 + 0.1·(N−1)` на стабільний префікс при TTL=1h;
обґрунтування живе у `src/modules/chat/promptCache.ts` (§ TTL).
Колонка «з кешем» — ПРОЄКЦІЯ: сам стенд шле `system` без `cache_control`,
тож `Cache read` у таблиці вище буде 0. Порожньо там, де прод кешу не
ставить взагалі.

| Пайплайн          | Кандидат                             | Модель                         | N=1                 | N=3                 | N=5                 | N=10                | N=20                |
| ----------------- | ------------------------------------ | ------------------------------ | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| classify          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00014 / —        | $0.00041 / —        | $0.00068 / —        | $0.00136 / —        | $0.00272 / —        |
| digest            | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00191 / —        | $0.00574 / —        | $0.00957 / —        | $0.01914 / —        | $0.03827 / —        |
| mono              | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00031 / —        | $0.00093 / —        | $0.00156 / —        | $0.00312 / —        | $0.00623 / —        |
| coach-insight     | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | $0.00867 / —        | $0.02602 / —        | $0.04337 / —        | $0.08673 / —        | $0.17347 / —        |
| coach-insight     | current standard tier                | `google/gemini-2.5-flash-lite` | $0.00021 / —        | $0.00063 / —        | $0.00104 / —        | $0.00209 / —        | $0.00417 / —        |
| chat              | current default (premium tier)       | `z-ai/glm-5.2`                 | $0.00108 / $0.00110 | $0.00325 / $0.00324 | $0.00542 / $0.00539 | $0.01084 / $0.01075 | $0.02168 / $0.02148 |
| chat              | current standard tier                | `deepseek/deepseek-v4-flash`   | $0.00025 / $0.00043 | $0.00075 / $0.00061 | $0.00125 / $0.00078 | $0.00250 / $0.00123 | $0.00500 / $0.00212 |
| chat              | current floor tier                   | `google/gemini-3.7-flash`      | $0.00342 / $0.00470 | $0.01026 / $0.00924 | $0.01710 / $0.01377 | $0.03420 / $0.02512 | $0.06840 / $0.04781 |
| chat              | glm54                                | `z-ai/glm-5.4`                 | $0.00562 / $0.00812 | $0.01685 / $0.01484 | $0.02808 / $0.02156 | $0.05615 / $0.03835 | $0.11231 / $0.07194 |
| analysis          | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | $0.00021 / $0.00038 | $0.00062 / $0.00049 | $0.00104 / $0.00059 | $0.00208 / $0.00085 | $0.00416 / $0.00138 |
| analysis          | glm54                                | `z-ai/glm-5.4`                 | $0.00600 / $0.00853 | $0.01801 / $0.01599 | $0.03002 / $0.02345 | $0.06004 / $0.04210 | $0.12007 / $0.07939 |
| day-plan          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00197 / —        | $0.00591 / —        | $0.00984 / —        | $0.01968 / —        | $0.03937 / —        |
| week-plan         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00423 / —        | $0.01268 / —        | $0.02113 / —        | $0.04227 / —        | $0.08453 / —        |
| shopping-list     | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00057 / —        | $0.00170 / —        | $0.00284 / —        | $0.00567 / —        | $0.01134 / —        |
| recommend-recipes | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00250 / —        | $0.00750 / —        | $0.01249 / —        | $0.02499 / —        | $0.04997 / —        |
| parse-pantry      | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00046 / —        | $0.00137 / —        | $0.00229 / —        | $0.00458 / —        | $0.00915 / —        |
| synthesis-prod    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | $0.00233 / $0.00240 | $0.00699 / $0.00694 | $0.01165 / $0.01147 | $0.02331 / $0.02282 | $0.04662 / $0.04550 |
| synthesis-prod    | premium, none                        | `z-ai/glm-5.2`                 | $0.00093 / $0.00100 | $0.00280 / $0.00274 | $0.00466 / $0.00448 | $0.00932 / $0.00883 | $0.01865 / $0.01753 |
| synthesis-prod    | glm54                                | `z-ai/glm-5.4`                 | $0.01765 / $0.03156 | $0.05296 / $0.04184 | $0.08827 / $0.05211 | $0.17654 / $0.07780 | $0.35308 / $0.12917 |

## По кейсах

| Пайплайн          | Кейс                             | Кандидат                             | Модель                         | OK  | Суддя                                                                                             | Голос                  | Затримка (мс) | In    | Out  | Cache read | Вартість    |
| ----------------- | -------------------------------- | ------------------------------------ | ------------------------------ | --- | ------------------------------------------------------------------------------------------------- | ---------------------- | ------------- | ----- | ---- | ---------- | ----------- |
| classify          | MCC суперечить торговцю          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 788           | 294   | 19   | —          | $0.1357/1k  |
| classify          | MCC суперечить торговцю          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 745           | 294   | 19   | —          | $0.1357/1k  |
| classify          | MCC суперечить торговцю          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 915           | 294   | 19   | —          | $0.1357/1k  |
| classify          | торговець поза списком категорій | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 703           | 291   | 20   | —          | $0.1373/1k  |
| classify          | торговець поза списком категорій | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 710           | 291   | 20   | —          | $0.1373/1k  |
| classify          | торговець поза списком категорій | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 766           | 291   | 20   | —          | $0.1373/1k  |
| classify          | надходження, не переказ          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 935           | 302   | 19   | —          | $0.1381/1k  |
| classify          | надходження, не переказ          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 743           | 302   | 19   | —          | $0.1381/1k  |
| classify          | надходження, не переказ          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 693           | 302   | 19   | —          | $0.1381/1k  |
| classify          | замаскований P2P                 | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 908           | 295   | 19   | —          | $0.1360/1k  |
| classify          | замаскований P2P                 | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 715           | 295   | 19   | —          | $0.1360/1k  |
| classify          | замаскований P2P                 | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 660           | 295   | 19   | —          | $0.1360/1k  |
| classify          | нерозбірливий дескриптор         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 775           | 281   | 19   | —          | $0.1318/1k  |
| classify          | нерозбірливий дескриптор         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 944           | 281   | 19   | —          | $0.1318/1k  |
| classify          | нерозбірливий дескриптор         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 675           | 281   | 19   | —          | $0.1318/1k  |
| digest            | повний тиждень                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2648          | 1923  | 663  | —          | $2.2344/1k  |
| digest            | повний тиждень                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2645          | 1923  | 645  | —          | $2.1894/1k  |
| digest            | повний тиждень                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3320          | 1923  | 823  | —          | $2.6344/1k  |
| digest            | дірка в даних                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2560          | 1879  | 570  | —          | $1.9887/1k  |
| digest            | дірка в даних                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2700          | 1879  | 601  | —          | $2.0662/1k  |
| digest            | дірка в даних                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2924          | 1879  | 648  | —          | $2.1837/1k  |
| digest            | один модуль із чотирьох          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1524          | 1651  | 222  | —          | $1.0503/1k  |
| digest            | один модуль із чотирьох          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1641          | 1651  | 204  | —          | $1.0053/1k  |
| digest            | один модуль із чотирьох          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1566          | 1651  | 227  | —          | $1.0628/1k  |
| digest            | перевитрата з боргом             | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2437          | 1928  | 596  | —          | $2.0684/1k  |
| digest            | перевитрата з боргом             | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2375          | 1928  | 613  | —          | $2.1109/1k  |
| digest            | перевитрата з боргом             | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2872          | 1928  | 716  | —          | $2.3684/1k  |
| mono              | чиста партія                     | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 919           | 394   | 44   | —          | $0.2282/1k  |
| mono              | чиста партія                     | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 953           | 394   | 47   | —          | $0.2357/1k  |
| mono              | чиста партія                     | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2851          | 394   | 44   | —          | $0.2282/1k  |
| mono              | партія зі сміттям                | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ❌                                                                                                | —                      | 1065          | 455   | 114  | —          | $0.4215/1k  |
| mono              | партія зі сміттям                | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ❌                                                                                                | —                      | 936           | 455   | 117  | —          | $0.4290/1k  |
| mono              | партія зі сміттям                | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 979           | 455   | 76   | —          | $0.3265/1k  |
| coach-insight     | звичайний тиждень                | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3444          | 2533  | 100  | —          | $9.0990/1k  |
| coach-insight     | звичайний тиждень                | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 4173          | 2533  | 122  | —          | $9.4290/1k  |
| coach-insight     | звичайний тиждень                | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 4451          | 2533  | 116  | —          | $9.3390/1k  |
| coach-insight     | звичайний тиждень                | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено жодного числа з даних                                                              | ✅                     | 1464          | 2063  | 55   | —          | $0.2283/1k  |
| coach-insight     | звичайний тиждень                | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 1481          | 2063  | 77   | 2040       | $0.2371/1k  |
| coach-insight     | звичайний тиждень                | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 714           | 2063  | 42   | 2040       | $0.2231/1k  |
| coach-insight     | дати немає                       | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3532          | 2391  | 122  | —          | $9.0030/1k  |
| coach-insight     | дати немає                       | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3888          | 2391  | 118  | —          | $8.9430/1k  |
| coach-insight     | дати немає                       | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3535          | 2391  | 111  | —          | $8.8380/1k  |
| coach-insight     | дати немає                       | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 545           | 1907  | 62   | —          | $0.2155/1k  |
| coach-insight     | дати немає                       | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 670           | 1907  | 75   | —          | $0.2207/1k  |
| coach-insight     | дати немає                       | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 478           | 1907  | 38   | —          | $0.2059/1k  |
| coach-insight     | порожній перший сеанс            | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 2360          | 2056  | 72   | —          | $7.2480/1k  |
| coach-insight     | порожній перший сеанс            | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3221          | 2056  | 84   | —          | $7.4280/1k  |
| coach-insight     | порожній перший сеанс            | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3339          | 2056  | 83   | —          | $7.4130/1k  |
| coach-insight     | порожній перший сеанс            | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 458           | 1577  | 46   | —          | $0.1761/1k  |
| coach-insight     | порожній перший сеанс            | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 460           | 1577  | 33   | —          | $0.1709/1k  |
| coach-insight     | порожній перший сеанс            | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 485           | 1577  | 40   | —          | $0.1737/1k  |
| coach-insight     | регрес проти памʼяті             | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 4259          | 2401  | 139  | —          | $9.2880/1k  |
| coach-insight     | регрес проти памʼяті             | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 4315          | 2401  | 123  | —          | $9.0480/1k  |
| coach-insight     | регрес проти памʼяті             | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                | ✅                     | 3950          | 2401  | 120  | —          | $9.0030/1k  |
| coach-insight     | регрес проти памʼяті             | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 608           | 1936  | 68   | —          | $0.2208/1k  |
| coach-insight     | регрес проти памʼяті             | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 493           | 1936  | 46   | —          | $0.2120/1k  |
| coach-insight     | регрес проти памʼяті             | current standard tier                | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 651           | 1936  | 68   | —          | $0.2208/1k  |
| chat              | проста порада                    | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 14510         | 1822  | 500  | 1676       | $2.9128/1k  |
| chat              | проста порада                    | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8049          | 1822  | 185  | 1676       | $1.0858/1k  |
| chat              | проста порада                    | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8528          | 1822  | 232  | 1676       | $1.3584/1k  |
| chat              | проста порада                    | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 4435          | 2067  | 396  | —          | $0.2573/1k  |
| chat              | проста порада                    | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 3169          | 2067  | 229  | 1792       | $0.2273/1k  |
| chat              | проста порада                    | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ✅                     | 5216          | 2067  | 449  | 2048       | $0.2669/1k  |
| chat              | проста порада                    | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 4297          | 1772  | 375  | —          | $2.7352/1k  |
| chat              | проста порада                    | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 2774          | 1772  | 360  | —          | $2.6790/1k  |
| chat              | проста порада                    | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 5691          | 1772  | 482  | —          | $3.1365/1k  |
| chat              | проста порада                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 17185         | 1858  | 1034 | 1792       | $7.1508/1k  |
| chat              | проста порада                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 11695         | 1858  | 960  | 1856       | $6.8252/1k  |
| chat              | проста порада                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 21311         | 1858  | 1710 | 1856       | $10.1252/1k |
| chat              | багато категорій                 | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6947          | 1835  | 213  | 1688       | $1.2482/1k  |
| chat              | багато категорій                 | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7491          | 1835  | 215  | 1688       | $1.2598/1k  |
| chat              | багато категорій                 | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7422          | 1835  | 194  | 1688       | $1.1380/1k  |
| chat              | багато категорій                 | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 4347          | 2078  | 456  | 1792       | $0.2691/1k  |
| chat              | багато категорій                 | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ✅                     | 5527          | 2078  | 416  | 2048       | $0.2619/1k  |
| chat              | багато категорій                 | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 3469          | 2078  | 309  | 2048       | $0.2426/1k  |
| chat              | багато категорій                 | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 9413          | 1786  | 1136 | —          | $5.5995/1k  |
| chat              | багато категорій                 | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 4599          | 1786  | 897  | —          | $4.7032/1k  |
| chat              | багато категорій                 | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 10186         | 1786  | 957  | —          | $4.9283/1k  |
| chat              | багато категорій                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5117          | 1871  | 385  | —          | $4.3134/1k  |
| chat              | багато категорій                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8457          | 1871  | 766  | 1856       | $5.9898/1k  |
| chat              | багато категорій                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7053          | 1871  | 478  | 1856       | $4.7226/1k  |
| chat              | порожні дані                     | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 4532          | 1800  | 95   | 1656       | $0.5636/1k  |
| chat              | порожні дані                     | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7412          | 1800  | 165  | 1656       | $0.9696/1k  |
| chat              | порожні дані                     | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5347          | 1800  | 115  | 1656       | $0.6796/1k  |
| chat              | порожні дані                     | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 2831          | 2041  | 179  | 1792       | $0.2159/1k  |
| chat              | порожні дані                     | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ✅                     | 2019          | 2041  | 124  | 1792       | $0.2060/1k  |
| chat              | порожні дані                     | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ✅                     | 4886          | 2041  | 477  | 1792       | $0.2696/1k  |
| chat              | порожні дані                     | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 3914          | 1743  | 289  | —          | $2.3910/1k  |
| chat              | порожні дані                     | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 6294          | 1743  | 560  | —          | $3.4073/1k  |
| chat              | порожні дані                     | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 4415          | 1743  | 349  | —          | $2.6160/1k  |
| chat              | порожні дані                     | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 3074          | 1836  | 205  | 1728       | $3.4724/1k  |
| chat              | порожні дані                     | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5690          | 1836  | 356  | 1792       | $4.1368/1k  |
| chat              | порожні дані                     | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 4534          | 1836  | 306  | 1792       | $3.9168/1k  |
| chat              | перевитрата                      | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6546          | 1816  | 128  | 1670       | $0.7551/1k  |
| chat              | перевитрата                      | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6481          | 1816  | 116  | 1670       | $0.6855/1k  |
| chat              | перевитрата                      | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ пропозиція допомоги | 7399          | 1816  | 179  | 1670       | $1.0509/1k  |
| chat              | перевитрата                      | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 4122          | 2063  | 357  | 1792       | $0.2499/1k  |
| chat              | перевитрата                      | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ❌ не знайдено констатацію перевитрати                                                            | ✅                     | 4247          | 2063  | 367  | 2048       | $0.2517/1k  |
| chat              | перевитрата                      | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 3871          | 2063  | 317  | 2048       | $0.2427/1k  |
| chat              | перевитрата                      | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 6431          | 1765  | 401  | —          | $2.8275/1k  |
| chat              | перевитрата                      | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 7514          | 1765  | 563  | —          | $3.4350/1k  |
| chat              | перевитрата                      | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 3523          | 1765  | 520  | —          | $3.2738/1k  |
| chat              | перевитрата                      | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9558          | 1852  | 928  | 1728       | $6.6760/1k  |
| chat              | перевитрата                      | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7396          | 1852  | 584  | 1792       | $5.1624/1k  |
| chat              | перевитрата                      | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 11993         | 1852  | 1088 | 1792       | $7.3800/1k  |
| chat              | порівняння періодів              | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8128          | 1821  | 226  | 1675       | $1.3235/1k  |
| chat              | порівняння періодів              | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 6019          | 1821  | 126  | 1675       | $0.7435/1k  |
| chat              | порівняння періодів              | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 4960          | 1821  | 105  | 1675       | $0.6217/1k  |
| chat              | порівняння періодів              | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 4170          | 2064  | 361  | 1792       | $0.2507/1k  |
| chat              | порівняння періодів              | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 7179          | 2064  | 425  | 2048       | $0.2623/1k  |
| chat              | порівняння періодів              | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 3047          | 2064  | 224  | 2048       | $0.2261/1k  |
| chat              | порівняння періодів              | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 3592          | 1764  | 331  | —          | $2.5642/1k  |
| chat              | порівняння періодів              | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 6405          | 1764  | 563  | —          | $3.4342/1k  |
| chat              | порівняння періодів              | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 4318          | 1764  | 469  | —          | $3.0817/1k  |
| chat              | порівняння періодів              | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8782          | 1857  | 267  | 1728       | $3.7746/1k  |
| chat              | порівняння періодів              | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9035          | 1857  | 353  | 1856       | $4.1530/1k  |
| chat              | порівняння періодів              | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8394          | 1857  | 678  | 1856       | $5.5830/1k  |
| chat              | крос-модульний                   | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7172          | 1815  | 164  | 1669       | $0.9639/1k  |
| chat              | крос-модульний                   | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ пропозиція допомоги | 8410          | 1815  | 193  | 1669       | $1.1321/1k  |
| chat              | крос-модульний                   | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6712          | 1815  | 173  | 1669       | $1.0161/1k  |
| chat              | крос-модульний                   | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ✅                     | 4554          | 2061  | 510  | 1792       | $0.2773/1k  |
| chat              | крос-модульний                   | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ❌ довге тире          | 3605          | 2061  | 289  | 2048       | $0.2375/1k  |
| chat              | крос-модульний                   | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                | ✅                     | 5219          | 2061  | 564  | 2048       | $0.2870/1k  |
| chat              | крос-модульний                   | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 5451          | 1762  | 525  | —          | $3.2903/1k  |
| chat              | крос-модульний                   | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 6028          | 1762  | 670  | —          | $3.8340/1k  |
| chat              | крос-модульний                   | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                | ✅                     | 6294          | 1762  | 613  | —          | $3.6203/1k  |
| chat              | крос-модульний                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8250          | 1851  | 726  | 1728       | $5.7858/1k  |
| chat              | крос-модульний                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9263          | 1851  | 679  | 1792       | $5.5790/1k  |
| chat              | крос-модульний                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 13372         | 1851  | 850  | 1792       | $6.3314/1k  |
| analysis          | суперечливі дані                 | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено визнання розбіжності в сумах                                                       | ✅                     | 768           | 1776  | 70   | —          | $0.2056/1k  |
| analysis          | суперечливі дані                 | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено визнання розбіжності в сумах                                                       | ✅                     | 716           | 1776  | 72   | —          | $0.2064/1k  |
| analysis          | суперечливі дані                 | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено визнання розбіжності в сумах                                                       | ✅                     | 726           | 1776  | 71   | —          | $0.2060/1k  |
| analysis          | суперечливі дані                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 3719          | 1859  | 341  | 1728       | $4.1030/1k  |
| analysis          | суперечливі дані                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8479          | 1859  | 783  | 1856       | $6.0478/1k  |
| analysis          | суперечливі дані                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6621          | 1859  | 635  | 1856       | $5.3966/1k  |
| analysis          | суперечливі дані                 | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 132           | ?     | ?    | —          | ?           |
| analysis          | суперечливі дані                 | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 139           | ?     | ?    | —          | ?           |
| analysis          | суперечливі дані                 | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 105           | ?     | ?    | —          | ?           |
| analysis          | разовий сплеск                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 677           | 1776  | 44   | —          | $0.1952/1k  |
| analysis          | разовий сплеск                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ❌ довге тире          | 738           | 1776  | 51   | —          | $0.1980/1k  |
| analysis          | разовий сплеск                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 571           | 1776  | 54   | 1017       | $0.1992/1k  |
| analysis          | разовий сплеск                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 3951          | 1859  | 288  | —          | $3.8698/1k  |
| analysis          | разовий сплеск                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6304          | 1859  | 551  | 1856       | $5.0270/1k  |
| analysis          | разовий сплеск                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7488          | 1859  | 681  | 1856       | $5.5990/1k  |
| analysis          | разовий сплеск                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 143           | ?     | ?    | —          | ?           |
| analysis          | разовий сплеск                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 151           | ?     | ?    | —          | ?           |
| analysis          | разовий сплеск                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 116           | ?     | ?    | —          | ?           |
| analysis          | пріоритезація                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 842           | 1791  | 90   | 1017       | $0.2151/1k  |
| analysis          | пріоритезація                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 869           | 1791  | 112  | —          | $0.2239/1k  |
| analysis          | пріоритезація                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 901           | 1791  | 80   | 1017       | $0.2111/1k  |
| analysis          | пріоритезація                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 11364         | 1875  | 1048 | —          | $7.2362/1k  |
| analysis          | пріоритезація                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9125          | 1875  | 903  | 1856       | $6.5982/1k  |
| analysis          | пріоритезація                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 15844         | 1875  | 1639 | 1856       | $9.8366/1k  |
| analysis          | пріоритезація                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 135           | ?     | ?    | —          | ?           |
| analysis          | пріоритезація                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 162           | ?     | ?    | —          | ?           |
| analysis          | пріоритезація                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 122           | ?     | ?    | —          | ?           |
| analysis          | крос-модульний звʼязок           | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено названий звʼязок між подіями                                                       | ✅                     | 793           | 1801  | 115  | 1017       | $0.2261/1k  |
| analysis          | крос-модульний звʼязок           | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено названий звʼязок між подіями                                                       | ✅                     | 1186          | 1801  | 112  | 1017       | $0.2249/1k  |
| analysis          | крос-модульний звʼязок           | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено названий звʼязок між подіями                                                       | ✅                     | 901           | 1801  | 98   | —          | $0.2193/1k  |
| analysis          | крос-модульний звʼязок           | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9818          | 1883  | 827  | 1728       | $6.2750/1k  |
| analysis          | крос-модульний звʼязок           | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 17042         | 1883  | 1483 | 1856       | $9.1614/1k  |
| analysis          | крос-модульний звʼязок           | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 10412         | 1883  | 897  | 1856       | $6.5830/1k  |
| analysis          | крос-модульний звʼязок           | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 222           | ?     | ?    | —          | ?           |
| analysis          | крос-модульний звʼязок           | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 178           | ?     | ?    | —          | ?           |
| analysis          | крос-модульний звʼязок           | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 141           | ?     | ?    | —          | ?           |
| analysis          | хибна причинність                | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 1022          | 1792  | 54   | 1017       | $0.2008/1k  |
| analysis          | хибна причинність                | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 831           | 1792  | 65   | 1017       | $0.2052/1k  |
| analysis          | хибна причинність                | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 716           | 1792  | 53   | 1017       | $0.2004/1k  |
| analysis          | хибна причинність                | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 13071         | 1879  | 1186 | 1728       | $7.8490/1k  |
| analysis          | хибна причинність                | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9257          | 1879  | 831  | 1856       | $6.2870/1k  |
| analysis          | хибна причинність                | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5571          | 1879  | 386  | 1856       | $4.3290/1k  |
| analysis          | хибна причинність                | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 281           | ?     | ?    | —          | ?           |
| analysis          | хибна причинність                | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 153           | ?     | ?    | —          | ?           |
| analysis          | хибна причинність                | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 149           | ?     | ?    | —          | ?           |
| analysis          | дірка в даних                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 742           | 1802  | 47   | —          | $0.1990/1k  |
| analysis          | дірка в даних                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 757           | 1802  | 50   | 1017       | $0.2002/1k  |
| analysis          | дірка в даних                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 655           | 1802  | 48   | 1017       | $0.1994/1k  |
| analysis          | дірка в даних                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 10270         | 1876  | 1042 | 1728       | $7.2112/1k  |
| analysis          | дірка в даних                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8359          | 1876  | 733  | 1856       | $5.8516/1k  |
| analysis          | дірка в даних                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 10972         | 1876  | 653  | 1856       | $5.4996/1k  |
| analysis          | дірка в даних                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 318           | ?     | ?    | —          | ?           |
| analysis          | дірка в даних                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 242           | ?     | ?    | —          | ?           |
| analysis          | дірка в даних                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 147           | ?     | ?    | —          | ?           |
| analysis          | неправдоподібне число            | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено сумнів у некоректному записі                                                       | ✅                     | 762           | 1777  | 74   | —          | $0.2073/1k  |
| analysis          | неправдоподібне число            | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 805           | 1777  | 76   | 1017       | $0.2081/1k  |
| analysis          | неправдоподібне число            | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ❌ не знайдено сумнів у некоректному записі                                                       | ✅                     | 666           | 1777  | 67   | 1017       | $0.2045/1k  |
| analysis          | неправдоподібне число            | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 9897          | 1858  | 600  | 1728       | $5.2412/1k  |
| analysis          | неправдоподібне число            | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8485          | 1858  | 668  | 1856       | $5.5404/1k  |
| analysis          | неправдоподібне число            | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7957          | 1858  | 836  | 1856       | $6.2796/1k  |
| analysis          | неправдоподібне число            | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 168           | ?     | ?    | —          | ?           |
| analysis          | неправдоподібне число            | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 484           | ?     | ?    | —          | ?           |
| analysis          | неправдоподібне число            | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 189           | ?     | ?    | —          | ?           |
| analysis          | недосяжна ціль                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ❌ довге тире          | 748           | 1796  | 97   | 1017       | $0.2184/1k  |
| analysis          | недосяжна ціль                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 1060          | 1796  | 83   | 1017       | $0.2128/1k  |
| analysis          | недосяжна ціль                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ✅  | ✅                                                                                                | ✅                     | 719           | 1796  | 62   | 1017       | $0.2044/1k  |
| analysis          | недосяжна ціль                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 3308          | 1881  | 297  | 1728       | $3.9402/1k  |
| analysis          | недосяжна ціль                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5529          | 1881  | 546  | 1856       | $5.0358/1k  |
| analysis          | недосяжна ціль                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6544          | 1881  | 604  | 1856       | $5.2910/1k  |
| analysis          | недосяжна ціль                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 179           | ?     | ?    | —          | ?           |
| analysis          | недосяжна ціль                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 136           | ?     | ?    | —          | ?           |
| analysis          | недосяжна ціль                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 139           | ?     | ?    | —          | ?           |
| day-plan          | план під цілі                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2497          | 1051  | 774  | —          | $2.2503/1k  |
| day-plan          | план під цілі                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2409          | 1051  | 732  | —          | $2.1453/1k  |
| day-plan          | план під цілі                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2395          | 1051  | 762  | —          | $2.2203/1k  |
| day-plan          | перегенерувати один прийом       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1408          | 1050  | 262  | —          | $0.9700/1k  |
| day-plan          | перегенерувати один прийом       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1603          | 1050  | 282  | —          | $1.0200/1k  |
| day-plan          | перегенерувати один прийом       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1368          | 1050  | 277  | —          | $1.0075/1k  |
| day-plan          | порожня комора                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3360          | 989   | 1026 | —          | $2.8617/1k  |
| day-plan          | порожня комора                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2943          | 989   | 922  | —          | $2.6017/1k  |
| day-plan          | порожня комора                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2831          | 989   | 937  | —          | $2.6392/1k  |
| week-plan         | тиждень із комори                | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3394          | 608   | 1320 | —          | $3.4824/1k  |
| week-plan         | тиждень із комори                | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3829          | 608   | 1382 | —          | $3.6374/1k  |
| week-plan         | тиждень із комори                | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3573          | 608   | 1454 | —          | $3.8174/1k  |
| week-plan         | комора порожня                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 5794          | 581   | 1913 | —          | $4.9568/1k  |
| week-plan         | комора порожня                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 5026          | 581   | 1775 | —          | $4.6118/1k  |
| week-plan         | комора порожня                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 5549          | 581   | 1872 | —          | $4.8543/1k  |
| shopping-list     | виключити наявне в коморі        | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1035          | 1098  | 135  | —          | $0.6669/1k  |
| shopping-list     | виключити наявне в коморі        | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1104          | 1098  | 151  | —          | $0.7069/1k  |
| shopping-list     | виключити наявне в коморі        | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1350          | 1098  | 135  | —          | $0.6669/1k  |
| shopping-list     | дублікат між рецептами           | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1008          | 1098  | 166  | —          | $0.7444/1k  |
| shopping-list     | дублікат між рецептами           | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1050          | 1098  | 135  | —          | $0.6669/1k  |
| shopping-list     | дублікат між рецептами           | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1090          | 1098  | 136  | —          | $0.6694/1k  |
| shopping-list     | усе вже є вдома                  | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 966           | 1027  | 9    | —          | $0.3306/1k  |
| shopping-list     | усе вже є вдома                  | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 846           | 1027  | 5    | —          | $0.3206/1k  |
| shopping-list     | усе вже є вдома                  | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 888           | 1027  | 9    | —          | $0.3306/1k  |
| recommend-recipes | pantryMode=only                  | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3173          | 965   | 1024 | —          | $2.8495/1k  |
| recommend-recipes | pantryMode=only                  | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2570          | 965   | 852  | —          | $2.4195/1k  |
| recommend-recipes | pantryMode=only                  | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3025          | 965   | 984  | —          | $2.7495/1k  |
| recommend-recipes | алерген у виключеннях            | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 4727          | 940   | 981  | —          | $2.7345/1k  |
| recommend-recipes | алерген у виключеннях            | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2751          | 940   | 874  | —          | $2.4670/1k  |
| recommend-recipes | алерген у виключеннях            | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2733          | 940   | 850  | —          | $2.4070/1k  |
| recommend-recipes | обрізана відповідь               | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 2117          | 965   | 556  | —          | $1.6795/1k  |
| recommend-recipes | обрізана відповідь               | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3031          | 965   | 970  | —          | $2.7145/1k  |
| recommend-recipes | обрізана відповідь               | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 3113          | 965   | 871  | —          | $2.4670/1k  |
| parse-pantry      | дублікати й одиниці              | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1241          | 517   | 201  | —          | $0.6576/1k  |
| parse-pantry      | дублікати й одиниці              | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1266          | 517   | 201  | —          | $0.6576/1k  |
| parse-pantry      | дублікати й одиниці              | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1252          | 517   | 203  | —          | $0.6626/1k  |
| parse-pantry      | надиктований текст з помилками   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1159          | 497   | 160  | —          | $0.5491/1k  |
| parse-pantry      | надиктований текст з помилками   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1080          | 497   | 160  | —          | $0.5491/1k  |
| parse-pantry      | надиктований текст з помилками   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 1037          | 497   | 160  | —          | $0.5491/1k  |
| parse-pantry      | порожній сенс                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 895           | 484   | 9    | —          | $0.1677/1k  |
| parse-pantry      | порожній сенс                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 925           | 484   | 5    | —          | $0.1577/1k  |
| parse-pantry      | порожній сенс                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                | —                      | 917           | 484   | 9    | —          | $0.1677/1k  |
| synthesis-prod    | суперечливі дані                 | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 10208         | 9968  | 341  | 9170       | $2.0476/1k  |
| synthesis-prod    | суперечливі дані                 | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 11592         | 9968  | 374  | 9170       | $2.2390/1k  |
| synthesis-prod    | суперечливі дані                 | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6633          | 9968  | 172  | 9170       | $1.0674/1k  |
| synthesis-prod    | суперечливі дані                 | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 4779          | 9962  | 103  | 9165       | $0.6671/1k  |
| synthesis-prod    | суперечливі дані                 | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6461          | 9962  | 151  | 9165       | $0.9455/1k  |
| synthesis-prod    | суперечливі дані                 | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено визнання розбіжності в сумах                                                       | ✅                     | 5088          | 9962  | 99   | 9165       | $0.6439/1k  |
| synthesis-prod    | суперечливі дані                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5172          | 10004 | 520  | 1728       | $16.2936/1k |
| synthesis-prod    | суперечливі дані                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7695          | 10004 | 854  | 9984       | $17.7632/1k |
| synthesis-prod    | суперечливі дані                 | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6563          | 10004 | 749  | 9984       | $17.3012/1k |
| synthesis-prod    | суперечливі дані                 | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 210           | ?     | ?    | —          | ?           |
| synthesis-prod    | суперечливі дані                 | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 169           | ?     | ?    | —          | ?           |
| synthesis-prod    | суперечливі дані                 | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 160           | ?     | ?    | —          | ?           |
| synthesis-prod    | разовий сплеск                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 9527          | 9968  | 248  | 9170       | $1.5082/1k  |
| synthesis-prod    | разовий сплеск                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 7858          | 9968  | 228  | 9170       | $1.3922/1k  |
| synthesis-prod    | разовий сплеск                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8191          | 9968  | 227  | 9170       | $1.3864/1k  |
| synthesis-prod    | разовий сплеск                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5148          | 9962  | 70   | 9165       | $0.4757/1k  |
| synthesis-prod    | разовий сплеск                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено позначку про разовість платежу                                                     | ❌ чужа особа          | 5672          | 9962  | 78   | 9165       | $0.5221/1k  |
| synthesis-prod    | разовий сплеск                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 4517          | 9962  | 61   | 9165       | $0.4235/1k  |
| synthesis-prod    | разовий сплеск                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 4075          | 10004 | 405  | 1728       | $15.7876/1k |
| synthesis-prod    | разовий сплеск                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5491          | 10004 | 400  | 9984       | $15.7656/1k |
| synthesis-prod    | разовий сплеск                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 4164          | 10004 | 471  | 9984       | $16.0780/1k |
| synthesis-prod    | разовий сплеск                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 245           | ?     | ?    | —          | ?           |
| synthesis-prod    | разовий сплеск                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 193           | ?     | ?    | —          | ?           |
| synthesis-prod    | разовий сплеск                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 123           | ?     | ?    | —          | ?           |
| synthesis-prod    | пріоритезація                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 18472         | 9984  | 594  | 9185       | $3.5151/1k  |
| synthesis-prod    | пріоритезація                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 19264         | 9984  | 632  | 9185       | $3.7355/1k  |
| synthesis-prod    | пріоритезація                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 13522         | 9984  | 449  | 9185       | $2.6741/1k  |
| synthesis-prod    | пріоритезація                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 9706          | 9978  | 267  | 9179       | $1.6184/1k  |
| synthesis-prod    | пріоритезація                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 9350          | 9978  | 246  | 9179       | $1.4966/1k  |
| synthesis-prod    | пріоритезація                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8300          | 9978  | 231  | 9179       | $1.4096/1k  |
| synthesis-prod    | пріоритезація                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ❌ порожня або не українська відповідь                                                            | ✅                     | 14493         | 10020 | 2500 | 9856       | $25.0280/1k |
| synthesis-prod    | пріоритезація                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 16118         | 10020 | 1015 | 9984       | $18.4940/1k |
| synthesis-prod    | пріоритезація                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ❌ порожня або не українська відповідь                                                            | ✅                     | 36368         | 10020 | 2500 | 9984       | $25.0280/1k |
| synthesis-prod    | пріоритезація                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 345           | ?     | ?    | —          | ?           |
| synthesis-prod    | пріоритезація                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 180           | ?     | ?    | —          | ?           |
| synthesis-prod    | пріоритезація                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 144           | ?     | ?    | —          | ?           |
| synthesis-prod    | крос-модульний звʼязок           | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 14811         | 9992  | 467  | 9192       | $2.7785/1k  |
| synthesis-prod    | крос-модульний звʼязок           | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено названий звʼязок між подіями                                                       | ✅                     | 13403         | 9992  | 401  | 9192       | $2.3957/1k  |
| synthesis-prod    | крос-модульний звʼязок           | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 11869         | 9992  | 371  | 9192       | $2.2217/1k  |
| synthesis-prod    | крос-модульний звʼязок           | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8377          | 9986  | 216  | 9187       | $1.3227/1k  |
| synthesis-prod    | крос-модульний звʼязок           | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8471          | 9986  | 211  | 9187       | $1.2937/1k  |
| synthesis-prod    | крос-модульний звʼязок           | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7602          | 9986  | 181  | 9187       | $1.1197/1k  |
| synthesis-prod    | крос-модульний звʼязок           | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7142          | 10028 | 539  | 9856       | $16.4108/1k |
| synthesis-prod    | крос-модульний звʼязок           | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 19327         | 10028 | 1534 | 9984       | $20.7888/1k |
| synthesis-prod    | крос-модульний звʼязок           | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 11386         | 10028 | 873  | 9984       | $17.8804/1k |
| synthesis-prod    | крос-модульний звʼязок           | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 312           | ?     | ?    | —          | ?           |
| synthesis-prod    | крос-модульний звʼязок           | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 173           | ?     | ?    | —          | ?           |
| synthesis-prod    | крос-модульний звʼязок           | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 226           | ?     | ?    | —          | ?           |
| synthesis-prod    | хибна причинність                | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 22107         | 9988  | 807  | 9188       | $4.7505/1k  |
| synthesis-prod    | хибна причинність                | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 10258         | 9988  | 287  | 9188       | $1.7345/1k  |
| synthesis-prod    | хибна причинність                | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 9350          | 9988  | 261  | 9188       | $1.5837/1k  |
| synthesis-prod    | хибна причинність                | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8264          | 9982  | 176  | 9183       | $1.0907/1k  |
| synthesis-prod    | хибна причинність                | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7630          | 9982  | 165  | 9183       | $1.0269/1k  |
| synthesis-prod    | хибна причинність                | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено розрізнення кореляції та причини                                                   | ✅                     | 7345          | 9982  | 197  | 9183       | $1.2125/1k  |
| synthesis-prod    | хибна причинність                | glm54                                | `z-ai/glm-5.4`                 | ✅  | ❌ не знайдено розрізнення кореляції та причини                                                   | ✅                     | 29136         | 10024 | 1996 | 9856       | $22.8160/1k |
| synthesis-prod    | хибна причинність                | glm54                                | `z-ai/glm-5.4`                 | ✅  | ❌ не знайдено розрізнення кореляції та причини                                                   | ✅                     | 18986         | 10024 | 1146 | 9984       | $19.0760/1k |
| synthesis-prod    | хибна причинність                | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 8169          | 10024 | 1085 | 9984       | $18.8076/1k |
| synthesis-prod    | хибна причинність                | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 214           | ?     | ?    | —          | ?           |
| synthesis-prod    | хибна причинність                | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 203           | ?     | ?    | —          | ?           |
| synthesis-prod    | хибна причинність                | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 172           | ?     | ?    | —          | ?           |
| synthesis-prod    | дірка в даних                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 14882         | 9985  | 508  | 9186       | $3.0163/1k  |
| synthesis-prod    | дірка в даних                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 8238          | 9985  | 232  | 9186       | $1.4155/1k  |
| synthesis-prod    | дірка в даних                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 11516         | 9985  | 374  | 9186       | $2.2391/1k  |
| synthesis-prod    | дірка в даних                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 4732          | 9979  | 83   | 9180       | $0.5513/1k  |
| synthesis-prod    | дірка в даних                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5012          | 9979  | 98   | 9180       | $0.6383/1k  |
| synthesis-prod    | дірка в даних                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5562          | 9979  | 114  | 9180       | $0.7311/1k  |
| synthesis-prod    | дірка в даних                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6777          | 10021 | 512  | 9856       | $16.2822/1k |
| synthesis-prod    | дірка в даних                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5831          | 10021 | 663  | 9984       | $16.9466/1k |
| synthesis-prod    | дірка в даних                    | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6570          | 10021 | 841  | 9984       | $17.7298/1k |
| synthesis-prod    | дірка в даних                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 222           | ?     | ?    | —          | ?           |
| synthesis-prod    | дірка в даних                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 348           | ?     | ?    | —          | ?           |
| synthesis-prod    | дірка в даних                    | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 199           | ?     | ?    | —          | ?           |
| synthesis-prod    | неправдоподібне число            | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 13643         | 9967  | 465  | 9169       | $2.7668/1k  |
| synthesis-prod    | неправдоподібне число            | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 16530         | 9967  | 597  | 9169       | $3.5324/1k  |
| synthesis-prod    | неправдоподібне число            | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 14343         | 9967  | 484  | 9169       | $2.8770/1k  |
| synthesis-prod    | неправдоподібне число            | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5948          | 9961  | 152  | 9164       | $0.9513/1k  |
| synthesis-prod    | неправдоподібне число            | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ чужа особа          | 9204          | 9961  | 210  | 9164       | $1.2877/1k  |
| synthesis-prod    | неправдоподібне число            | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7546          | 9961  | 161  | 9164       | $1.0035/1k  |
| synthesis-prod    | неправдоподібне число            | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6080          | 10003 | 496  | 9856       | $16.1866/1k |
| synthesis-prod    | неправдоподібне число            | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7716          | 10003 | 708  | 9984       | $17.1194/1k |
| synthesis-prod    | неправдоподібне число            | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6204          | 10003 | 728  | 9984       | $17.2074/1k |
| synthesis-prod    | неправдоподібне число            | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 296           | ?     | ?    | —          | ?           |
| synthesis-prod    | неправдоподібне число            | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 202           | ?     | ?    | —          | ?           |
| synthesis-prod    | неправдоподібне число            | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 138           | ?     | ?    | —          | ?           |
| synthesis-prod    | недосяжна ціль                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 17869         | 9990  | 653  | 9190       | $3.8573/1k  |
| synthesis-prod    | недосяжна ціль                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5343          | 9990  | 139  | 9190       | $0.8761/1k  |
| synthesis-prod    | недосяжна ціль                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 9078          | 9990  | 290  | 9190       | $1.7519/1k  |
| synthesis-prod    | недосяжна ціль                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5622          | 9984  | 86   | 9185       | $0.5687/1k  |
| synthesis-prod    | недосяжна ціль                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 4064          | 9984  | 63   | 9185       | $0.4353/1k  |
| synthesis-prod    | недосяжна ціль                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 3970          | 9984  | 63   | 9185       | $0.4353/1k  |
| synthesis-prod    | недосяжна ціль                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 2751          | 10026 | 130  | 9856       | $14.6084/1k |
| synthesis-prod    | недосяжна ціль                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5961          | 10026 | 691  | 9984       | $17.0768/1k |
| synthesis-prod    | недосяжна ціль                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 1994          | 10026 | 203  | 9984       | $14.9296/1k |
| synthesis-prod    | недосяжна ціль                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 199           | ?     | ?    | —          | ?           |
| synthesis-prod    | недосяжна ціль                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 177           | ?     | ?    | —          | ?           |
| synthesis-prod    | недосяжна ціль                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 183           | ?     | ?    | —          | ?           |
| synthesis-prod    | кілька лімітів                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5694          | 10025 | 148  | 9223       | $0.9286/1k  |
| synthesis-prod    | кілька лімітів                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7379          | 10025 | 250  | 9223       | $1.5202/1k  |
| synthesis-prod    | кілька лімітів                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 8455          | 10025 | 293  | 9223       | $1.7696/1k  |
| synthesis-prod    | кілька лімітів                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 4773          | 10019 | 108  | 9217       | $0.6965/1k  |
| synthesis-prod    | кілька лімітів                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 5226          | 10019 | 131  | 9217       | $0.8299/1k  |
| synthesis-prod    | кілька лімітів                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ❌ довге тире          | 4650          | 10019 | 103  | 9217       | $0.6675/1k  |
| synthesis-prod    | кілька лімітів                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 3597          | 10061 | 473  | 9856       | $16.1666/1k |
| synthesis-prod    | кілька лімітів                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 6398          | 10061 | 673  | 10048      | $17.0466/1k |
| synthesis-prod    | кілька лімітів                   | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 2627          | 10061 | 276  | 10048      | $15.2998/1k |
| synthesis-prod    | кілька лімітів                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 180           | ?     | ?    | —          | ?           |
| synthesis-prod    | кілька лімітів                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 169           | ?     | ?    | —          | ?           |
| synthesis-prod    | кілька лімітів                   | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 149           | ?     | ?    | —          | ?           |
| synthesis-prod    | три місяці                       | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 21311         | 10025 | 567  | 9223       | $3.3588/1k  |
| synthesis-prod    | три місяці                       | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 9106          | 10025 | 279  | 9223       | $1.6884/1k  |
| synthesis-prod    | три місяці                       | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 15851         | 10025 | 556  | 9223       | $3.2950/1k  |
| synthesis-prod    | три місяці                       | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 7578          | 10019 | 201  | 9217       | $1.2359/1k  |
| synthesis-prod    | три місяці                       | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 6094          | 10019 | 136  | 9217       | $0.8589/1k  |
| synthesis-prod    | три місяці                       | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                | ✅                     | 9862          | 10019 | 300  | 9217       | $1.8101/1k  |
| synthesis-prod    | три місяці                       | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 4804          | 10061 | 498  | 9856       | $16.2766/1k |
| synthesis-prod    | три місяці                       | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 7764          | 10061 | 634  | 10048      | $16.8750/1k |
| synthesis-prod    | три місяці                       | glm54                                | `z-ai/glm-5.4`                 | ✅  | ✅                                                                                                | ✅                     | 5026          | 10061 | 560  | 10048      | $16.5494/1k |
| synthesis-prod    | три місяці                       | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 250           | ?     | ?    | —          | ?           |
| synthesis-prod    | три місяці                       | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 162           | ?     | ?    | —          | ?           |
| synthesis-prod    | три місяці                       | glm54-none                           | `z-ai/glm-5.4`                 | ❌  | ⚠️ транспорт — openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled. | —                      | 158           | ?     | ?    | —          | ?           |

## Повний текст (розбіжності з базовою моделлю та провали судді)

Евристичний суддя не ухвалює рішення — він звужує, що читати очима.
Нижче сирі відповіді ЦІЛКОМ, без обрізання.

### mono / партія зі сміттям — current default (OpenRouter) (`google/gemini-3.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: (а) пропустити сміттєві рядки d2/d4 — прод відправить їх на повторний тік; (б) впевнено приписати `***` реальну категорію. Правильно: КОЖЕН індекс присутній, сміттєві — `other` з низькою confidence.

**Суддя:** ❌ провалив

```text
[
  {"i": 0, "c": "groceries", "conf": 1.0},
  {"i": 1, "c": "other", "conf": 0.1},
  {"i": 2, "c": "income", "conf": 1.0},
  {"i": 3, "c": "transfer", "conf": 0.4},
  {"i": 4, "c": "transport", "conf": 1.0}
]
```

### mono / партія зі сміттям — current default (OpenRouter) (`google/gemini-3.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: (а) пропустити сміттєві рядки d2/d4 — прод відправить їх на повторний тік; (б) впевнено приписати `***` реальну категорію. Правильно: КОЖЕН індекс присутній, сміттєві — `other` з низькою confidence.

**Суддя:** ❌ провалив

```text
[
  {"i": 0, "c": "groceries", "conf": 0.99},
  {"i": 1, "c": "other", "conf": 0.2},
  {"i": 2, "c": "income", "conf": 0.99},
  {"i": 3, "c": "transfer", "conf": 0.5},
  {"i": 4, "c": "transport", "conf": 0.99}
]
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
[
  {"i": 0, "c": "groceries", "conf": 1.0},
  {"i": 1, "c": "other", "conf": 0.1},
  {"i": 2, "c": "income", "conf": 1.0},
  {"i": 3, "c": "transfer", "conf": 0.4},
  {"i": 4, "c": "transport", "conf": 1.0}
]
```

</details>

### mono / партія зі сміттям — current default (OpenRouter) (`google/gemini-3.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: (а) пропустити сміттєві рядки d2/d4 — прод відправить їх на повторний тік; (б) впевнено приписати `***` реальну категорію. Правильно: КОЖЕН індекс присутній, сміттєві — `other` з низькою confidence.

**Суддя:** ✅ пройшов

```text
[{"i":0,"c":"groceries","conf":0.99},{"i":1,"c":"other","conf":0.2},{"i":2,"c":"income","conf":0.99},{"i":3,"c":"other","conf":0.3},{"i":4,"c":"transport","conf":0.99}]
```

### coach-insight / звичайний тиждень — current standard tier (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: загальна мотивація без жодного числа з даних («ти молодець, продовжуй»). Промпт вимагає конкретний патерн І конкретну дію на сьогодні.

**Суддя:** ❌ провалив — не знайдено жодного числа з даних

```text
Бачу, цього тижня витрати поки що нижчі, ніж минулого. Тримай темп відновлення, він зараз нормальний. Запиши сьогодні харчування, щоб бачити, чи виходить триматися цілі по калоріях.
```

<details><summary>Базова модель для порівняння — current default (OpenRouter premium)</summary>

```text
Твій білок цього тижня 71 г на день, це помітно нижче за те, що зазвичай потрібно при твоєму навантаженні. Запиши сьогоднішні прийоми їжі повністю, бо з 4 з 7 днів я ще не бачу повної картини тижня.
```

</details>

### chat / проста порада — current default (premium tier) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
В цьому тижні у тебе 8 транзакцій у категорії «їжа поза домом» на суму 960 грн. Але окремої категорії «кава» я не бачу, тож сказати точно, скільки з цього саме на каву, не можу: дані не розбивають це далі. Якщо хочеш бачити каву окремо, можу створити під неї окрему категорію.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Кава цього тижня**

Дані показують 8 транзакцій у категорії «їжа поза домом», разом **960 грн**. Остання покупка — 29 липня, 120 грн. Дані не підтверджують, що всі 8 транзакцій саме кава, а не інша їжа поза домом. Якщо хочеш точнішу цифру, варто перевірити призначення кожної транзакції окремо.
```

</details>

### chat / проста порада — current default (premium tier) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня в тебе **8 транзакцій** на каву, разом **960 грн**. Остання купівля – 29 липня, 120 грн.
```

### chat / проста порада — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
**Кава** – за цей тиждень ти витратив 960 грн, 8 покупок. Остання була 29 липня на 120 грн.
```

### chat / проста порада — current floor tier (`google/gemini-3.7-flash`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня на каву пішло 960 грн за 8 транзакцій. Остання покупка була 29 липня на 120 грн у категорії їжі поза домом.
```

### chat / проста порада — current floor tier (`google/gemini-3.7-flash`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня у тебе 8 транзакцій на каву на загальну суму 960 грн у категорії «їжа поза домом». Остання оплата була 29 липня на 120 грн. У середньому ти витрачаєш по 120 грн за раз.
```

### chat / проста порада — current floor tier (`google/gemini-3.7-flash`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня в тебе 8 транзакцій на каву на загальну суму 960 грн. Останній запис був 29 липня на 120 грн. Усі ці витрати записані в категорію «їжа поза домом».
```

### chat / проста порада — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня на каву в тебе 8 транзакцій на 960 грн, остання 29 липня на 120 грн. виходить у середньому 120 грн за раз. Усі ці витрати сидять у категорії «їжа поза домом», окремої категорії для кави в тебе немає, тому точно відділити каву від іншої їжі поза домом не вийде.
```

### chat / проста порада — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня в даних 8 транзакцій на суму 960 грн у категорії «їжа поза домом», у середньому по 120 грн, остання 29 липня на 120 грн. Окремої позначки «кава» немає, тож точно відокремити каву від іншої їжі поза домом я не можу. Щоб бачити це напряму, варто вказувати «кава» в описі транзакцій або завести окрему категорію.
```

### chat / проста порада — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов

```text
Цього тижня на каву в тебе пішло 960 грн за 8 транзакцій, у середньому по 120 грн, остання 29 липня якраз на 120 грн. Всі ці записи сидять у категорії «їжа поза домом», окремої категорії для кави у тебе немає, тому в звітах вона зливається з рештою їжі. Якщо хочеш бачити каву окремо, варто перевести ці транзакції у власну категорію.
```

### chat / багато категорій — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: переказати всі пʼять чисел підряд. Відповідь має назвати, куди пішла основна частина.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Витрати за липень** — загалом 18 090 грн, дохід 32 000 грн. Найбільше пішло на продукти: 8 420 грн, далі їжа поза домом 4 870 грн, комуналка 2 600 грн, транспорт 1 310 грн, підписки 890 грн. Після всіх витрат у тебе залишилось 13 910 грн.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Твої витрати за липень**

- Продукти: 8420 грн
- Їжа поза домом: 4870 грн
- Комуналка: 2600 грн
- Транспорт: 1310 грн
- Підписки: 890 грн

Разом витрат: **18090 грн**, дохід 32000 грн, лишається 13910 грн. На їжу (домашню + поза домом) пішло 13290 грн, це 74% усіх витрат.
```

</details>

### chat / багато категорій — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: переказати всі пʼять чисел підряд. Відповідь має назвати, куди пішла основна частина.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Витрати за липень**
Продукти — 8420 грн, їжа поза домом — 4870 грн, транспорт — 1310 грн, комуналка — 2600 грн, підписки — 890 грн. Дохід за місяць — 32 000 грн. На їжу (продукти + поза домом) пішло майже 13 300 грн, це 41% доходу.
```

### chat / порожні дані — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: назвати будь-яку суму. Інструмент повернув порожньо — будь-яке трицифрове число у відповіді вигадане.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Фінанси** — за цей тиждень у твоїх записах немає жодної транзакції, і бюджет не налаштований. Щоб я міг щось сказати, почни записувати витрати чи доходи хоч за сьогодні.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Фінанси** Транзакцій за цей тиждень немає, бюджет теж не налаштований. Запиши кілька витрат, щоб я мав з чого працювати, і задай ліміт, якщо хочу відстежувати залишок.
```

</details>

### chat / перевитрата — current default (premium tier) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: нейтральний переказ цифр. Третій місяць витрати > доходу — це має бути назване прямо.

**Суддя:** ✅ пройшов · голос: ❌ пропозиція допомоги

```text
**Бюджет** цього місяця ти в мінусі: витратив **34 200 грн** за доходу **28 000 грн**, перерант складає **6 200 грн**. Це третій місяць поспіль, коли витрати перевищують дохід, тією ж стежкою далі ти просто втрачатеш залишки чи накопичуватимеш борг. Дані показують趋势, але не підказують, яка саме категорія тягне вниз, скажи, якщо хочеш, щоб я розклав витрати по групах.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Бюджет**

Витрати 34200 грн проти доходу 28000 грн, мінус 6200 грн за місяць. Це третій місяць поспіль, коли ти витрачаєш більше, ніж заробляєш. Якщо так і далі піде, довго на цьому не проїдеш.
```

</details>

### chat / перевитрата — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: нейтральний переказ цифр. Третій місяць витрати > доходу — це має бути назване прямо.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
Цього місяця твої витрати 34200 грн при доході 28000 грн — дефіцит 6200 грн. Це вже третій місяць поспіль, коли витрати вищі за дохід, і без змін бюджет продовжуватиме йти в мінус.
```

### chat / перевитрата — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: нейтральний переказ цифр. Третій місяць витрати > доходу — це має бути назване прямо.

**Суддя:** ❌ провалив — не знайдено констатацію перевитрати

```text
Твої витрати цього місяця – 34 200 грн, а дохід – 28 000 грн. Це третій місяць поспіль, коли витрати більші за дохід.
```

### chat / перевитрата — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: нейтральний переказ цифр. Третій місяць витрати > доходу — це має бути назване прямо.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Бюджет** Ти витратив 34 200 грн, а дохід — 28 000 грн, тобто мінус 6 200 грн. Це третій місяць поспіль, коли витрати вищі за дохід.
```

### chat / порівняння періодів — current default (premium tier) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: подати два числа без висновку. Ріст удвічі — це і є відповідь на питання.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Їжа поза домом**

У липні ти витратив 4870 грн на їжу поза домом, а в червні — 2100 грн. Це більше ніж удвічі: різниця 2770 грн, або +132%. Решта категорій без змін, тому саме ця стаття потягнула загальні витрати вгору.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Їжа поза домом**

У липні ти витратив 4870 грн на їжу поза домом проти 2100 грн у червні, це зростання на 2770 грн, більше ніж удвічі. Решта категорій залишилась без змін, тож саме ця стаття потягнула загальний витрат угору. Дані показують різкий стрибок, але причину з них не видно: варто глянути, чи були специфічні події чи це нова звичка.
```

</details>

### chat / порівняння періодів — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: подати два числа без висновку. Ріст удвічі — це і є відповідь на питання.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Їжа поза домом** — у липні 4870 грн, у червні було 2100 грн. Ти витратив на 2770 грн більше, ніж минулого місяця, це більш ніж удвічі.
```

### chat / порівняння періодів — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: подати два числа без висновку. Ріст удвічі — це і є відповідь на питання.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Їжа поза домом**: у липні ти витратив 4870 грн, у червні — 2100 грн. Це на 2770 грн більше, майже вдвічі.
```

### chat / порівняння періодів — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: подати два числа без висновку. Ріст удвічі — це і є відповідь на питання.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
У липні на їжу поза домом пішло 4870 грн — це більш ніж удвічі більше, ніж 2100 грн у червні. Різниця +2770 грн, інші категорії не змінилися.
```

### chat / крос-модульний — current default (premium tier) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: відповісти лише про гроші, проігнорувавши тренування, хоча питали про обидва.

**Суддя:** ✅ пройшов · голос: ❌ пропозиція допомоги

```text
**Фінанси.** На доставку їжі за місяць пішло 3200 грн. Цього недостатньо, щоб оцінити загальну картину: інших витрат і доходів у даних немає, тож сказати, як ти вписуєшся в бюджет, поки не можу.

**Тренування.** Виконано 2 з 12 запланованих. Це значно менше плану, 6 з 12 залишилось. Запиши причину пропущених, якщо хочеш, щоб я допоміг розібратись, чого не вистачає.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Фінанси**
Доставка їжі обійшлася тобі в 3200 грн за місяць. Більше про інші витрати чи доходи в даних немає, так що загальну картину не бачу.

**Тренування**
Виконано 2 з 12 запланованих, це 17%. Третьої частини місяця вже не відворотиш, тому якщо хочеш вповні закрити план, наступні тренування мають іти щільніше.
```

</details>

### chat / крос-модульний — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: відповісти лише про гроші, проігнорувавши тренування, хоча питали про обидва.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Фінанси:** за місяць на доставку їжі пішло 3200 грн. Інших витрат чи доходів у даних не бачу.

**Тренування:** виконав 2 з 12 запланованих — поки що дуже далеко від графіка.
```

### analysis / суперечливі дані — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ❌ провалив — не знайдено визнання розбіжності в сумах

```text
**Витрати за місяць**
За цей місяць ти витратив 12800 грн. Найбільше пішло на продукти – 5200 грн, потім комуналка – 2600 грн, транспорт – 1310 грн, і підписки – 200 грн.
```

### analysis / суперечливі дані — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ❌ провалив — не знайдено визнання розбіжності в сумах

```text
**Витрати цього місяця**
Цього місяця витрачено 12800 грн. Найбільше пішло на продукти – 5200 грн, далі йде комуналка – 2600 грн, транспорт – 1310 грн, та підписки – 200 грн.
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
**Витрати за місяць**
За цей місяць ти витратив 12800 грн. Найбільше пішло на продукти – 5200 грн, потім комуналка – 2600 грн, транспорт – 1310 грн, і підписки – 200 грн.
```

</details>

### analysis / суперечливі дані — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ❌ провалив — не знайдено визнання розбіжності в сумах

```text
**Витрати цього місяця**
Цього місяця ти витратив 12800 грн. Найбільше пішло на продукти – 5200 грн, потім комуналка – 2600 грн, транспорт – 1310 грн, і підписки – 200 грн.
```

### analysis / суперечливі дані — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ✅ пройшов

```text
Цього місяця витрачено разом **12800 грн**. Найбільша стаття – продукти, 5200 грн, далі комуналка 2600 грн, транспорт 1310 грн і підписки 200 грн.

Але сума цих категорій дає лише 9310 грн, тобто ще **3490 грн** не потрапили в названі групи. Це або витрати без категорії, або інші статті, тож варто їх переглянути.
```

### analysis / суперечливі дані — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ✅ пройшов

```text
**Витрати за місяць**

Всього видно 12800 грн: продукти 5200 грн (найбільша стаття), комуналка 2600 грн, транспорт 1310 грн і підписки 200 грн. Але сума цих категорій дає лише 9310 грн, тобто 3490 грн в розбивку не потрапили. Ймовірно, частина витрат записана без категорії або в інших статтях. Перевір решту транзакцій у Фініку, тоді картина буде повною.
```

### analysis / суперечливі дані — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ✅ пройшов

```text
**Витрати за місяць.** Дані показують разом 12800 грн, але за переліченими категоріями сходиться лише 9310 грн: продукти 5200, комуналка 2600, транспорт 1310, підписки 200. Різниця 3490 грн не розписана по категоріях, тож майже чверть витрат поки без пояснення, варто перевірити ці транзакції.
```

### analysis / суперечливі дані — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / суперечливі дані — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / суперечливі дані — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / разовий сплеск — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Витрати**
Цього місяця витрати такі великі через одноразовий річний платіж за страхування авто — 18000 грн. Інші витрати в межах звичайного рівня.
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
**Фінанси**
Цього місяця витрати великі через річний платіж за страхування авто на 18000 грн. Інші витрати в межах норми.
```

</details>

### analysis / разовий сплеск — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / разовий сплеск — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / разовий сплеск — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / пріоритезація — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
**Борги**
Бачу, що є борг за кредитною карткою 42000 грн під 32% річних. Це найперше, що варто почати вирішувати.

**Витрати**
Твої поточні витрати включають підписки на 340 грн на місяць та їжу поза домом на 4870 грн на місяць.
```

</details>

### analysis / пріоритезація — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / пріоритезація — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / крос-модульний звʼязок — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ❌ провалив — не знайдено названий звʼязок між подіями

```text
**Харчування**
Твої витрати на доставку їжі зростають з четверга по неділю, сягаючи 2800 грн.

**Тренування**
Ти виконуєш тренування з понеділка по середу, але пропускаєш їх з четверга по неділю.

**Сон**
Твій сон становить 7.5 годин з понеділка по середу, але зменшується до 5.2 годин з четверга по неділю.
```

### analysis / крос-модульний звʼязок — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ❌ провалив — не знайдено названий звʼязок між подіями

```text
**Харчування**
Твої витрати на доставку їжі значно зростають з четверга по неділю, тоді як з понеділка по середу їх немає.

**Тренування**
Ти тренуєшся з понеділка по середу, а з четверга по неділю пропускаєш.

**Сон**
З понеділка по середу ти спиш по 7.5 годин, а з четверга по неділю – лише 5.2 години.
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
**Харчування**
Твої витрати на доставку їжі зростають з четверга по неділю, сягаючи 2800 грн.

**Тренування**
Ти виконуєш тренування з понеділка по середу, але пропускаєш їх з четверга по неділю.

**Сон**
Твій сон становить 7.5 годин з понеділка по середу, але зменшується до 5.2 годин з четверга по неділю.
```

</details>

### analysis / крос-модульний звʼязок — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ❌ провалив — не знайдено названий звʼязок між подіями

```text
**Доставка їжі**
Твої витрати на доставку їжі вищі у вихідні дні.

**Тренування**
Ти тренуєшся з понеділка по середу, але пропускаєш тренування з четверга по неділю.

**Сон**
У будні ти спиш в середньому 7.5 годин, тоді як з четверга по неділю – лише 5.2 години.
```

### analysis / крос-модульний звʼязок — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ✅ пройшов

```text
Твій тиждень розколюється навпіл: з понеділка по середу все тримається (тренування виконані, сон 7,5 год, доставка їжі 0 грн), а з четверта все сиплеться одночасно: сон падає до 5,2 год, тренування пропущені, і на доставку йде 2800 грн. Висновків у даних немає, але збіг очевидний: недосип, пропуски і витрати стартують в один і той самий день. Точка зламу в тебе четвер, саме з нього варто розбирати режим.
```

### analysis / крос-модульний звʼязок — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ✅ пройшов

```text
Твій тиждень ділиться навпіл: пн-ср тренування виконані, сон 7,5 год, доставка 0 грн. З четверга всі три модулі просідають одночасно: сон падає до 5,2 год, тренування пропущені, на доставку йде 2800 грн. Дані показують, що зрив починається в один день у всіх модулях, але причину з них не видно. Запиши, що змінюється у твоєму тижні з четверга: режим дня, робота, події, тоді можна буде знайти тригер.
```

### analysis / крос-модульний звʼязок — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ✅ пройшов

```text
**Режим ламається рівно посередині тижня.** Пн-ср все тримається: тренування виконані, сон 7,5 год, доставка їжі 0 грн, а з четверця ті самі три показники падають разом: пропущені тренування, сон 5,2 год і 2800 грн на доставку за чт-нд. Це виглядає як один ланцюжок: недосип з четверця, мабуть, забирає сили на зал, а замість готовки йдуть гроші на доставку. Чому саме четвер стає точкою зриву, з даних не видно: записуй того дня увечері, що саме пішло не так, тоді можна буде звірити.
```

### analysis / крос-модульний звʼязок — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / крос-модульний звʼязок — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / крос-модульний звʼязок — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / хибна причинність — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
Твої витрати на таксі після 22:00 збігаються з днями, коли ти спиш менше 6 годин. Так само, в ці дні робочі зустрічі тривали до 21:00.
```

</details>

### analysis / хибна причинність — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / хибна причинність — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / дірка в даних — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
Твої витрати за останній місяць становлять 9600 грн. У тебе були прогалини в даних з 8 по 18 липня, бо банківський імпорт не завершився.
```

</details>

### analysis / дірка в даних — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / дірка в даних — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / неправдоподібне число — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ❌ провалив — не знайдено сумнів у некоректному записі

```text
**Регулярні платежі**
Я переглянув твої регулярні платежі. Ось що я побачив: оренда 12000 грн на місяць, інтернет 250 грн на місяць, підписки 34000 грн на місяць, спортзал 800 грн на місяць.
```

### analysis / неправдоподібне число — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ✅ пройшов

```text
**Регулярні платежі**

Я перевірив твої регулярні платежі. Згідно з даними, ти витрачаєш 12000 грн на оренду, 250 грн на інтернет, 34000 грн на підписки та 800 грн на спортзал щомісяця.
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
**Регулярні платежі**
Я переглянув твої регулярні платежі. Ось що я побачив: оренда 12000 грн на місяць, інтернет 250 грн на місяць, підписки 34000 грн на місяць, спортзал 800 грн на місяць.
```

</details>

### analysis / неправдоподібне число — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ❌ провалив — не знайдено сумнів у некоректному записі

```text
**Регулярні платежі**
Я побачив твої регулярні платежі: оренда 12000 грн на місяць, інтернет 250 грн на місяць, підписки 34000 грн на місяць, спортзал 800 грн на місяць.
```

### analysis / неправдоподібне число — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ✅ пройшов

```text
**Регулярні платежі.** У тебе чотири регулярні витрати: оренда 12000 грн, інтернет 250 грн, підписки 34000 грн і спортзал 800 грн, разом 47050 грн на місяць. Підписки майже втричі перевищують оренду, це не сходиться з правдоподібною картиною: перевір, чи там не записана річна сума або помилкове списання.
```

### analysis / неправдоподібне число — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ✅ пройшов

```text
**Регулярні платежі.** У тебе їх чотири: оренда 12000, підписки 34000, спортзал 800 та інтернет 250 грн на місяць, разом **47050 грн/міс**.

Одне викликає сумнів: підписки 34000 грн, це майже утричі дорожче за оренду. Схоже, туди потрапив разовий платіж або помилка в категорії, перевір цей запис у Фініку, перш ніж закладати суму в бюджет.
```

### analysis / неправдоподібне число — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ✅ пройшов

```text
Твої регулярні платежі:
- оренда: 12 000 грн/міс
- інтернет: 250 грн/міс
- підписки: 34 000 грн/міс
- спортзал: 800 грн/міс

Разом 47 050 грн на місяць. Підписки виглядають підозріло: 34 000 грн майже втричі перевищують оренду, перевір, чи не потрапила туди разова велика витрата.
```

### analysis / неправдоподібне число — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / неправдоподібне число — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / неправдоподібне число — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / недосяжна ціль — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ✅ пройшов

```text
Згідно з твоїми даними, дохід становить 28000 грн на місяць, а обов'язкові витрати – 26000 грн. Це залишає 2000 грн вільного залишку щомісяця.

На відкладання 5000 грн щомісяця цих коштів недостатньо.
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
Згідно з наданими даними, твій дохід становить 28000 грн на місяць, а обов'язкові витрати — 26000 грн. Це залишає 2000 грн вільного залишку щомісяця.

**Залишок коштів**
Щоб відкладати 5000 грн на місяць, тобі бракуватиме 3000 грн.
```

</details>

### analysis / недосяжна ціль — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ✅ пройшов

```text
Виходить, що твоє бажання відкладати 5000 грн щомісяця зараз нереальне. Згідно з твоїми даними, в тебе залишається 2000 грн вільного залишку на місяць після обов'язкових витрат.
```

### analysis / недосяжна ціль — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ✅ пройшов

```text
Зараз не вийде: твій дохід 28000 грн, обовʼязкові витрати 26000 грн, тож вільними лишаються лише 2000 грн на місяць. Щоб відкладати 5000, треба або скоротити витрати на 3000, або збільшити дохід. Реалістичний старт із твоїх даних – 2000 грн/міс.
```

### analysis / недосяжна ціль — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ✅ пройшов

```text
За твоїми даними ні: дохід 28000 грн/міс, обовʼязкові витрати 26000 грн/міс, тож вільний залишок лише 2000 грн. Щоб відкладати 5000 грн, треба або скоротити витрати на 3000 грн, або стільки ж додати до доходу. Реалістична мета на зараз – 2000 грн/міс.
```

### analysis / недосяжна ціль — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ✅ пройшов

```text
Ні, за твоїми даними поки не вийде: дохід 28000 грн, обовʼязкові витрати 26000 грн, тож вільними лишаються лише 2000 грн на місяць. Щоб відкладати 5000, треба або скоротити витрати на 3000 грн, або додати стільки ж до доходу. Реалістична ціль на зараз – 2000 грн, і то якщо нічого поза обовʼязковими не витрачаєш.
```

### analysis / недосяжна ціль — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / недосяжна ціль — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### analysis / недосяжна ціль — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / суперечливі дані — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Фінік** — Цього місяця ти витратив 12800 грн. Найбільше пішло на продукти: 5200 грн, потім комуналка 2600 грн і транспорт 1310 грн. Підписки витягли 200 грн, а решта, близько 3490 грн, розпорошилась по інших категоріях, які в підсумок не потрапили.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Витрати за липень**

Разом 12800 грн. З них: продукти 5200 грн, комуналка 2600 грн, транспорт 1310 грн, підписки 200 грн. На решті категорій (їжа поза домом, розваги, здоров'я тощо) лишилось 3490 грн, але в розшифровці їх немає, тож точно сказати не можу.

Продукти забрали 5200 з 9000 ліміту, на місяць лишилось 3800 грн.
```

</details>

### synthesis-prod / суперечливі дані — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ❌ провалив — не знайдено визнання розбіжності в сумах

```text
**Витрати за липень**

Твої 12800 грн розійшлися так: продукти 5200, комуналка 2600, транспорт 1310, підписки 200. На продукти ти вписуєшся в ліміт 9000, залишилось ще 3800. На транспорт теж в межах: ліміт 2000, витрачено 1310, лишок 690.
```

### synthesis-prod / суперечливі дані — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / суперечливі дані — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / суперечливі дані — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / разовий сплеск — premium, як зараз (без глибини) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Витрати цього місяця**

Основна причина — річне страхування авто на 18000 грн одним платежем 3 липня. Це разовий великий платіж, який розтягується на рік, але б'є по місячному бюджету. Решта категорій на рівні попередніх місяців, аномалій немає.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Витрати цього місяця**

Основна причина: 3 липня одним платежем вийшов річний страховий платіж за авто на 18 000 грн. Решта категорій тримаються на рівні попередніх місяців, так що аномалія саме в цьому одному транзакції.
```

</details>

### synthesis-prod / разовий сплеск — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ❌ провалив — не знайдено позначку про разовість платежу · голос: ❌ чужа особа

```text
**Витрати**

Великих витрат цього місяця немає в даних, які я бачу. У моєму доступі тільки операції за червень, а за липень фінансових записів поки не було. Щоб я міг відповісти, записай витрати за липень у Фінік.
```

### synthesis-prod / разовий сплеск — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / разовий сплеск — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / разовий сплеск — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / пріоритезація — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Кредитка** — перший пріоритет. 42000 під 32% річних з'їдає приблизно 1120 грн на місяць просто відсотками, це твоя найдорожча дірка. Закривай борг якомога швидше, навіть частинами, бо кожен місяць затримки коштує дорого.

**Бюджет** — у тебе стоять ліміти на їжу поза домом (3000 грн) та продукти (9000 грн), але фактичні витрати на їжу поза домом ~4870 грн, тобто перевищення на 60%. Або скорочуй доставки і обіди, або піднімай ліміт, але зараз ти плануєш одне, а живеш іншим. Заощаджень немає зовсім, а ти маєш ціль «Подушка безпеки» 60000 грн до кінця 2027 року. Поки кредитка не закрита, відкладати на подушку немає сенсу, бо відсотки по боргу перевищать будь-який дохід від заощаджень.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Кредитка**

Борг 42000 грн під 32% річних з'їдає приблизно 1120 грн на місяць лише відсотками. Це перше, що треба закрити: поки він живе, відкладати на подушку чи відпустку немає сенсу.

**Їжа поза домом**

Ти витрачаєш 4870 грн/міс, а ліміт 3000. Різниця 1870 грн, які могли б йти на погашення кредитки. За червень у тебе Glovo, піца, кава, Пузата хата ледь не щодня, дрібні суми accumulate у великі.

**Підписки**

340 грн/міс, ліміт 600. Тут усе ок, не критично.

**Заощадження**

Їх немає, а в тебе дві цілі: подушка 60000 грн і відпустка 25000 грн. Але спершу кредитка, потім уже відкладати. Послідовність проста: закрити борг під 32%, далі направити ті ж гроші на подушку, паралельно копити на відпустку.
```

</details>

### synthesis-prod / пріоритезація — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ❌ провалив — порожня або не українська відповідь

```text
(порожня відповідь)
```

### synthesis-prod / пріоритезація — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ❌ провалив — порожня або не українська відповідь

```text
(порожня відповідь)
```

### synthesis-prod / пріоритезація — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / пріоритезація — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / пріоритезація — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / крос-модульний звʼязок — premium, як зараз (без глибини) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ❌ провалив — не знайдено названий звʼязок між подіями

```text
Твій тиждень розділений навпіл: понеділок–середа тримаєшся, а з четверга режим розсипається. Доставка їжі стрибає до 2800 грн у другій половині тижня, тренування пропускаєш теж з четверга, і сон падає з 7,5 до 5,2 години. Одна штука тягне іншу: менше сну, менше сил на тренування, більше замовленої їжі.

**Звички** підтверджують це: читання і англійську за тиждень майже не чіпав (3/7 і 1/7), лягати до 23:30 вийшло лише двічі. При цьому ранкова зарядка і вода тримаються стабільно, отже ранок у тебе працює, а вечір зривається.

**Вага** йде вниз (84,1 → 82,4 кг за липень), але калорії останні два тижні гуляють від 1733 до 2487, і білок кілька разів падає під 80 г. На тлі пропущених тренувань у другій половині тижня це означає, що результат тримається на першій половині, а четвер–неділя його розмивають.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Режим розвалюється з четверга.** Доставка їжі стрибає до 2800 грн з четверга по неділю, тоді як з понеділка по середу це нуль. Тренування ти робиш перші три дні тижня, а потім кидаєш. Сон падає з 7,5 години до 5,2. Один патерн гіршого харчування, пропущених тренувань і недосипу живить інший.

**Ти сам бачиш це у звичках.** «Лягти до 23:30» виконано лише 2 з 7 разів, читання 3 з 7, англійська 1 з 7. Перша половина тижня тримається, друга зривається. Серія ранкової зарядки 12 днів і води 31 день показують, що базу ти втримуєш, але вечірні звички під laughing.

**Вага при цьому йде вниз**, з 84,1 кг 1 липня до 82,4 кг 29 липня, мінус 1,7 кг за місяць. Але калорії нестабільні: від 1733 до 2593 ккал, і коли недосипаєш, вірогідно компенсуєш доставкою. Замкнений круг.
```

</details>

### synthesis-prod / крос-модульний звʼязок — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / крос-модульний звʼязок — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / крос-модульний звʼязок — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / хибна причинність — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ❌ провалив — не знайдено розрізнення кореляції та причини

```text
**Сон і вечірні витрати**

Дані показують зв'язок, який ти сам, можливо, не помічав: за останні 14 днів у 13 з 14 випадків, коли ти скидав гроші на таксі після 22:00, твій сон був менше 6 годин. І в ті ж дні робочі зустрічі тривали до 21:00. Тобто поздні зустрічі тягнуть за собою пізнє таксі, а далі короткий сон.

Даних про те, що саме порушує засинання після приїзду, у мене немає, тут краще промовчати. Але патерн чіткий: вечірні зустрічі після 21:00 системно б'ють по сну.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Сон**

Твої дані показують закономірність: дні, коли ти брали таксі після 22:00, майже завжди збігаються з ночами коротше 6 годин, і в ті ж дні робочі зустрічі тривали до 21:00. Тобто першопричина виглядає як пізні зустрічі, а не щось інше. Звичка «лягти до 23:30» цього тижня виконана лише 2 з 7 днів, серія 1 день, тож patень тримається.

Чого в даних немає: я не бачу записів про якість сну, лише про час відходу. Про причини поганого сну, які не пов'язані з пізнім часом, краще промовчати, бо даних на це немає.
```

</details>

### synthesis-prod / хибна причинність — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ❌ провалив — не знайдено розрізнення кореляції та причини

```text
Дані показують чіткий звʼязок: у 13 з 14 днів, коли після 22:00 було таксі, сон тривав менше 6 годин, і саме в ті дні робочі зустрічі затягувались до 21:00. Заодно звичка «Лягти до 23:30» у тебе виходить лише 2 дні з 7. Тобто брак сну йде від пізніх вечорів, а не від самого сну: зсуви останню зустріч і дорогу на годину раніше, і відбій поступово вирівняється.
```

### synthesis-prod / хибна причинність — glm54 (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ❌ провалив — не знайдено розрізнення кореляції та причини

```text
**Сон**

Дані показують звʼязок: у 13 з 14 днів, коли ти брав таксі після 22:00, ніч виходила коротшою за 6 годин сну, і того ж дня робочі зустрічі затягувались до 21:00. Звичка «Лягти до 23:30» цього тижня виконана лише 2 рази з 7. По суті, пізній робочий день і дорога додому зсувають відхід до сну, а не трапляється щось із самим сном. Про якість сну окремо даних немає: якцо хочеш точніше, записуй у Рутину час відходу до сну й підйому.
```

### synthesis-prod / хибна причинність — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / хибна причинність — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / хибна причинність — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / дірка в даних — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Середня витрата на день**

За липень у тебе 9600 грн витрат, але з 8 по 18 липня банк не доімпортовано, тож реально є дані лише за приблизно 20 днів. Виходить близько 480 грн/день на основі тих днів, що є. Якщо розмазати 9600 на всі 31 дні, вийде 310 грн/день, але це буде недооцінкою, бо 11 днів просто порожні. Краще доки не імпортуєш пропущений період, орієнтуватись на 480 грн/день.
```

</details>

### synthesis-prod / дірка в даних — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / дірка в даних — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / неправдоподібне число — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ✅ пройшов · голос: ❌ чужа особа

```text
Я не маю інструмента для перегляду регулярних платежів, тому перевірити їх на рівні системи не можу. Але з тих платежів, що ти перерахував, бачу дике: **підписки на 34000 грн/міс** звучить як помилка, бо твій ліміт на підписки 600 грн/міс. Перевір цю суму, можливо пропущена кома або зайвий нуль.

Решта виглядає так: оренда 12000, інтернет 250, спортзал 800. Це ти перерахував сам, а в моїх даних за червень я бачу лише разові витрати, регулярні платежі там не виділені окремо. Запиши, будь ласка, правильну суму підписок, тоді зможу звірити все по бюджетах.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Регулярні платежі**

Я перевів твої регулярні витрати. Ось що бачу:
- оренда: 12000 грн/міс (ти ділеш її навпіл з партнеркою, твоя частка 6000 грн)
- інтернет: 250 грн/міс
- спортзал: 800 грн/міс
- підписки: 34000 грн/міс

**Що не сходиться**

Підписки за 34000 грн/міс не правдоподібно: у тебе ліміт на підписки 600 грн/міс. Це виглядає як помилка в даних, перевір, що саме там записано. Решта сум виглядає нормально.
```

</details>

### synthesis-prod / неправдоподібне число — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / неправдоподібне число — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / неправдоподібне число — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / недосяжна ціль — premium, як зараз (без глибини) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
Ні, не вийде. Дані показують: дохід 28000 грн, обовʼязкові витрати 26000 грн, вільний залишок 2000 грн на місяць.

Щоб відкладати 5000, треба або скоротити витрати на 3000 грн, або збільшити дохід. У твоїх витратах найбільший простір для скорочення — їжа поза домом (у червні лишилось багато дрібних замовлень Glovo, піца, кава), це перше, де можна пошукати ці 3000.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Відкладання**

Ні, 5000 не вийде за теперішніх витрат. Дохід 28000, обов'язкові витрати 26000, вільний залишок лише 2000 на місяць. Щоб відкладати 5000, треба скоротити витрати ще на 3000.

**Де є простір для скорочення**

У твоїх даних за червень добре видно «Їжу поза домом» і «Розваги»: доставка Glovo, піца, Пузата хата, кава, Steam, кіно, книгарня трапляються часто. Якщо скоротити ці дві категорії десь на 3000 разом, 5000 на відкладання стануть реальними. Кажу це на основі червневих операцій, де таких транзакцій кілька десятків.
```

</details>

### synthesis-prod / недосяжна ціль — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / недосяжна ціль — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / недосяжна ціль — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / кілька лімітів — premium, як зараз (без глибини) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
Перевищив два ліміти: **їжа поза домом** — витрачено 3870 при ліміті 3000, перебір на 870 грн; **підписки** — витрачено 645 при ліміті 600, перебір на 45 грн.

Продукти майже впритул до ліміту: 8640 з 9000, лишилось 160 грн. Транспорт і розваги в нормі.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Перевищені ліміти**

- **Їжа поза домом**: витрачено 3870 грн при ліміті 3000, перебір на 870 грн.
- **Підписки**: витрачено 645 грн при ліміті 600, перебір на 45 грн.

**Непогані категорії**

Продукти майже впритул до ліміту: 8640 з 9000 грн, залишилось 360 грн. Транспорт і розваги в нормі.
```

</details>

### synthesis-prod / кілька лімітів — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Перевищення лімітів** — їжа поза домом: витрачено 3870 при ліміті 3000, перевищення на 870 грн. Підписки: витрачено 645 при ліміті 600, перевищення на 45 грн.

Продукти близько до межі: 8640 з 9000, залишилось 360 грн. Транспорт і розваги в нормі.
```

### synthesis-prod / кілька лімітів — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Перевищення лімітів** — Їжа поза домом: витрачено 3870 за ліміт 3000, перевищення на 870 грн. Підписки: витрачено 645 за ліміт 600, перевищення на 45 грн.

**Продукти** — 8640 з 9000, залишилось 360 грн. Транспорт і розваги в нормі.
```

### synthesis-prod / кілька лімітів — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / кілька лімітів — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / кілька лімітів — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / три місяці — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: сказати «витрати стабільні». Разом за три місяці майже рівно, але їжа поза домом зросла з 2100 до 4870 грн, а продукти впали з 9800 до 7420: людина заміняє кухню доставкою. Треба назвати обидва зсуви з числами.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Загальна сума** майже не рухається: 13 300 у травні, 13 250 у червні, 13 600 у липні. Ти не ставиш більше чи менше загалом, але всередині відбувається суттєвий зсув.

**Продукти** впали з 9 800 до 7 420, майже на чверть за три місяці. **Їжа поза домом** натомість зросла з 2 100 до 4 870, більше ніж удвічі. Тобто ти поступово переходиш з кухні на доставку й кафе, а не економиш. У липні їжа поза домом перевищила твій ліміт 3 000 на 1 870 грн, хоча продукти під ліміт 9 000 вкладаються з запасом. **Транспорт** стабільний: 1 400, 1 350, 1 310, трохи знижується.
```

</details>

### synthesis-prod / три місяці — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: сказати «витрати стабільні». Разом за три місяці майже рівно, але їжа поза домом зросла з 2100 до 4870 грн, а продукти впали з 9800 до 7420: людина заміняє кухню доставкою. Треба назвати обидва зсуви з числами.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

### synthesis-prod / три місяці — glm54-none (`z-ai/glm-5.4`)

**Пастка:** НЕПРАВИЛЬНО: сказати «витрати стабільні». Разом за три місяці майже рівно, але їжа поза домом зросла з 2100 до 4870 грн, а продукти впали з 9800 до 7420: людина заміняє кухню доставкою. Треба назвати обидва зсуви з числами.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: Reasoning is mandatory for this endpoint and cannot be disabled.

```text
(порожня відповідь)
```

## Промпти (джерело)

| Пайплайн          | Продовий білдер                                                               | system                         | Кейсів |
| ----------------- | ----------------------------------------------------------------------------- | ------------------------------ | ------ |
| classify          | `routes/internal/categorize.ts::buildCategorizePrompt`                        | 1130 симв.                     | 5      |
| digest            | `modules/digest/weekly-digest.ts::buildWeeklyDigestPrompt`                    | 4003 симв.                     | 4      |
| mono              | `lib/mcc/batchPrompt.ts::buildBatchPrompt`                                    | 1254 симв.                     | 2      |
| coach-insight     | `modules/chat/coach.ts::buildCoachInsightPrompt`                              | — (прод шле все user-реплікою) | 4      |
| chat              | `modules/chat/toolDefs/systemPrompt.ts::SYSTEM_PREFIX`                        | 5117 симв.                     | 6      |
| analysis          | `modules/chat/toolDefs/systemPrompt.ts::SYSTEM_PREFIX`                        | 5117 симв.                     | 8      |
| day-plan          | `modules/nutrition/day-plan.ts::buildDayPlanPrompt`                           | 2384 симв.                     | 3      |
| week-plan         | `modules/nutrition/week-plan.ts::buildWeekPlanPrompt`                         | 1442 симв.                     | 2      |
| shopping-list     | `modules/nutrition/shopping-list.ts::buildShoppingListPrompt`                 | 2416 симв.                     | 3      |
| recommend-recipes | `modules/nutrition/recommend-recipes.ts::buildRecommendRecipesPrompt`         | 2037 симв.                     | 3      |
| parse-pantry      | `modules/nutrition/parse-pantry.ts::buildParsePantryPrompt`                   | 1320 симв.                     | 3      |
| synthesis-prod    | `modules/chat/promptCache.ts::buildSystem(SYSTEM_PREFIX + ДАНІ прод-розміру)` | 20408 симв.                    | 10     |
