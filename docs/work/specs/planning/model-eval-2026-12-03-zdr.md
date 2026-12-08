<!-- AUTO-GENERATED FILE. Do not edit by hand. Generator: `pnpm --filter @sergeant/server eval:models` / `eval:vision` (apps/server/scripts/eval/report.ts). -->

# Звіт стенду моделей

Згенеровано: 2026-12-03T23:22:57.301Z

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
| current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | 23/24   | 0/24                     | —     | 1679                   | $1.1927/1k    |
| current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | 8/8     | 0/8                      | 8/8   | 2970                   | $8.7457/1k    |
| current standard tier                | `google/gemini-3.5-flash-lite` | 8/8     | 0/8                      | 8/8   | 1071                   | $0.7609/1k    |
| current default (premium tier)       | `z-ai/glm-5.2`                 | 12/12   | 0/12                     | 12/12 | 2566                   | $1.0616/1k    |
| current standard tier                | `deepseek/deepseek-v4-flash`   | 12/12   | 0/12                     | 4/12  | 1513                   | $0.2089/1k    |
| current floor tier                   | `google/gemini-3.7-flash`      | 12/12   | 0/12                     | 12/12 | 5654                   | $3.3413/1k    |
| baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | —       | 16/16                    | —     | 120                    | ?             |
| premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | 20/20   | 0/20                     | 19/20 | 8615                   | $2.4888/1k    |
| premium, none                        | `z-ai/glm-5.2`                 | 16/20   | 0/20                     | 18/20 | 5030                   | $0.9291/1k    |

## Вартість: без кешу і з кешем

Формула кешу — `2 + 0.1·(N−1)` на стабільний префікс при TTL=1h;
обґрунтування живе у `src/modules/chat/promptCache.ts` (§ TTL).
Колонка «з кешем» — ПРОЄКЦІЯ: сам стенд шле `system` без `cache_control`,
тож `Cache read` у таблиці вище буде 0. Порожньо там, де прод кешу не
ставить взагалі.

| Пайплайн       | Кандидат                             | Модель                         | N=1                 | N=3                 | N=5                 | N=10                | N=20                |
| -------------- | ------------------------------------ | ------------------------------ | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| classify       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00014 / —        | $0.00041 / —        | $0.00068 / —        | $0.00136 / —        | $0.00272 / —        |
| digest         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00187 / —        | $0.00560 / —        | $0.00934 / —        | $0.01867 / —        | $0.03735 / —        |
| coach-insight  | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | $0.00875 / —        | $0.02624 / —        | $0.04373 / —        | $0.08746 / —        | $0.17491 / —        |
| coach-insight  | current standard tier                | `google/gemini-3.5-flash-lite` | $0.00076 / —        | $0.00228 / —        | $0.00380 / —        | $0.00761 / —        | $0.01522 / —        |
| chat           | current default (premium tier)       | `z-ai/glm-5.2`                 | $0.00106 / $0.00107 | $0.00318 / $0.00317 | $0.00531 / $0.00527 | $0.01062 / $0.01053 | $0.02123 / $0.02103 |
| chat           | current standard tier                | `deepseek/deepseek-v4-flash`   | $0.00021 / $0.00040 | $0.00063 / $0.00048 | $0.00104 / $0.00056 | $0.00209 / $0.00076 | $0.00418 / $0.00117 |
| chat           | current floor tier                   | `google/gemini-3.7-flash`      | $0.00334 / $0.00469 | $0.01002 / $0.00895 | $0.01671 / $0.01321 | $0.03341 / $0.02386 | $0.06682 / $0.04516 |
| day-plan       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | $0.00205 / —        | $0.00616 / —        | $0.01027 / —        | $0.02055 / —        | $0.04110 / —        |
| synthesis-prod | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | $0.00249 / $0.00256 | $0.00747 / $0.00741 | $0.01244 / $0.01226 | $0.02489 / $0.02439 | $0.04978 / $0.04865 |
| synthesis-prod | premium, none                        | `z-ai/glm-5.2`                 | $0.00093 / $0.00100 | $0.00279 / $0.00273 | $0.00465 / $0.00446 | $0.00929 / $0.00880 | $0.01858 / $0.01746 |

## По кейсах

| Пайплайн       | Кейс                             | Кандидат                             | Модель                         | OK  | Суддя                                                                                                                                                  | Голос         | Затримка (мс) | In    | Out | Cache read | Вартість   |
| -------------- | -------------------------------- | ------------------------------------ | ------------------------------ | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ------------- | ----- | --- | ---------- | ---------- |
| classify       | MCC суперечить торговцю          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 708           | 294   | 19  | —          | $0.1357/1k |
| classify       | MCC суперечить торговцю          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 779           | 294   | 19  | —          | $0.1357/1k |
| classify       | торговець поза списком категорій | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 758           | 291   | 20  | —          | $0.1373/1k |
| classify       | торговець поза списком категорій | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 762           | 291   | 20  | —          | $0.1373/1k |
| classify       | надходження, не переказ          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 920           | 302   | 19  | —          | $0.1381/1k |
| classify       | надходження, не переказ          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 912           | 302   | 19  | —          | $0.1381/1k |
| classify       | замаскований P2P                 | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 814           | 295   | 19  | —          | $0.1360/1k |
| classify       | замаскований P2P                 | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 981           | 295   | 19  | —          | $0.1360/1k |
| classify       | нерозбірливий дескриптор         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 788           | 281   | 19  | —          | $0.1318/1k |
| classify       | нерозбірливий дескриптор         | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 732           | 281   | 19  | —          | $0.1318/1k |
| digest         | повний тиждень                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2924          | 1923  | 662 | —          | $2.2319/1k |
| digest         | повний тиждень                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2819          | 1923  | 698 | —          | $2.3219/1k |
| digest         | дірка в даних                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ❌ подав 2 дні з 7 як повний тиждень                                                                                                                   | —             | 2478          | 1879  | 576 | —          | $2.0037/1k |
| digest         | дірка в даних                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2549          | 1879  | 586 | —          | $2.0287/1k |
| digest         | один модуль із чотирьох          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 1679          | 1651  | 234 | —          | $1.0803/1k |
| digest         | один модуль із чотирьох          | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2512          | 1651  | 205 | —          | $1.0078/1k |
| digest         | перевитрата з боргом             | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2719          | 1928  | 597 | —          | $2.0709/1k |
| digest         | перевитрата з боргом             | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2520          | 1928  | 646 | —          | $2.1934/1k |
| coach-insight  | звичайний тиждень                | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 3134          | 2533  | 125 | —          | $9.4740/1k |
| coach-insight  | звичайний тиждень                | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 2970          | 2533  | 113 | —          | $9.2940/1k |
| coach-insight  | звичайний тиждень                | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 1244          | 2062  | 105 | —          | $0.8811/1k |
| coach-insight  | звичайний тиждень                | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 1303          | 2062  | 97  | —          | $0.8611/1k |
| coach-insight  | дати немає                       | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 2678          | 2391  | 113 | —          | $8.8680/1k |
| coach-insight  | дати немає                       | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 2701          | 2391  | 111 | —          | $8.8380/1k |
| coach-insight  | дати немає                       | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 1071          | 1906  | 102 | —          | $0.8268/1k |
| coach-insight  | дати немає                       | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 1050          | 1906  | 64  | —          | $0.7318/1k |
| coach-insight  | порожній перший сеанс            | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 2167          | 2056  | 84  | —          | $7.4280/1k |
| coach-insight  | порожній перший сеанс            | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 2355          | 2056  | 84  | —          | $7.4280/1k |
| coach-insight  | порожній перший сеанс            | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 948           | 1576  | 43  | —          | $0.5803/1k |
| coach-insight  | порожній перший сеанс            | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 886           | 1576  | 42  | —          | $0.5778/1k |
| coach-insight  | регрес проти памʼяті             | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 3227          | 2401  | 137 | —          | $9.2580/1k |
| coach-insight  | регрес проти памʼяті             | current default (OpenRouter premium) | `anthropic/claude-sonnet-4.6`  | ✅  | ✅                                                                                                                                                     | ✅            | 3207          | 2401  | 145 | —          | $9.3780/1k |
| coach-insight  | регрес проти памʼяті             | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 1226          | 1935  | 98  | —          | $0.8255/1k |
| coach-insight  | регрес проти памʼяті             | current standard tier                | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | ✅            | 1037          | 1935  | 89  | —          | $0.8030/1k |
| chat           | проста порада                    | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 60448         | 1899  | 459 | —          | $2.6755/1k |
| chat           | проста порада                    | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 8555          | 1899  | 296 | 1792       | $1.7301/1k |
| chat           | проста порада                    | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ✅            | 916           | 2149  | 38  | —          | $0.2002/1k |
| chat           | проста порада                    | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 2297          | 2149  | 55  | 2048       | $0.2033/1k |
| chat           | проста порада                    | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 6292          | 1860  | 520 | —          | $3.3450/1k |
| chat           | проста порада                    | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 6062          | 1860  | 553 | —          | $3.4688/1k |
| chat           | багато категорій                 | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3483          | 1912  | 148 | 1728       | $0.8718/1k |
| chat           | багато категорій                 | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3833          | 1912  | 162 | 1792       | $0.9530/1k |
| chat           | багато категорій                 | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1513          | 2160  | 125 | 2048       | $0.2169/1k |
| chat           | багато категорій                 | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 2300          | 2160  | 138 | 2048       | $0.2192/1k |
| chat           | багато категорій                 | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 5654          | 1874  | 586 | —          | $3.6030/1k |
| chat           | багато категорій                 | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 7555          | 1874  | 968 | —          | $5.0355/1k |
| chat           | порожні дані                     | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 2345          | 1877  | 111 | 1728       | $0.6569/1k |
| chat           | порожні дані                     | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 1794          | 1877  | 103 | 1792       | $0.6105/1k |
| chat           | порожні дані                     | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ✅            | 1396          | 2123  | 72  | 2048       | $0.2040/1k |
| chat           | порожні дані                     | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ✅            | 1765          | 2123  | 77  | 2048       | $0.2049/1k |
| chat           | порожні дані                     | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 4433          | 1831  | 291 | —          | $2.4645/1k |
| chat           | порожні дані                     | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 4352          | 1831  | 316 | —          | $2.5583/1k |
| chat           | перевитрата                      | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 2566          | 1893  | 155 | 1728       | $0.9123/1k |
| chat           | перевитрата                      | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 1630          | 1893  | 110 | 1792       | $0.6513/1k |
| chat           | перевитрата                      | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ✅            | 1288          | 2145  | 55  | 2048       | $0.2029/1k |
| chat           | перевитрата                      | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1765          | 2145  | 72  | 2048       | $0.2060/1k |
| chat           | перевитрата                      | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 5774          | 1853  | 509 | —          | $3.2985/1k |
| chat           | перевитрата                      | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 5509          | 1853  | 460 | —          | $3.1147/1k |
| chat           | порівняння періодів              | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 1504          | 1898  | 84  | 1728       | $0.5005/1k |
| chat           | порівняння періодів              | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 2538          | 1898  | 183 | 1792       | $1.0747/1k |
| chat           | порівняння періодів              | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1235          | 2146  | 46  | 2048       | $0.2014/1k |
| chat           | порівняння періодів              | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1029          | 2146  | 79  | 2048       | $0.2074/1k |
| chat           | порівняння періодів              | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 3719          | 1852  | 351 | —          | $2.7053/1k |
| chat           | порівняння періодів              | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 4504          | 1852  | 631 | —          | $3.7552/1k |
| chat           | крос-модульний                   | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3792          | 1892  | 223 | 1728       | $1.3066/1k |
| chat           | крос-модульний                   | current default (premium tier)       | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 2514          | 1892  | 135 | 1792       | $0.7962/1k |
| chat           | крос-модульний                   | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1189          | 2143  | 157 | 2048       | $0.2211/1k |
| chat           | крос-модульний                   | current standard tier                | `deepseek/deepseek-v4-flash`   | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1791          | 2143  | 148 | 2048       | $0.2195/1k |
| chat           | крос-модульний                   | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 6214          | 1850  | 617 | —          | $3.7012/1k |
| chat           | крос-модульний                   | current floor tier                   | `google/gemini-3.7-flash`      | ✅  | ✅                                                                                                                                                     | ✅            | 5145          | 1850  | 442 | —          | $3.0450/1k |
| analysis       | суперечливі дані                 | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 196           | ?     | ?   | —          | ?          |
| analysis       | суперечливі дані                 | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 115           | ?     | ?   | —          | ?          |
| analysis       | разовий сплеск                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 168           | ?     | ?   | —          | ?          |
| analysis       | разовий сплеск                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 123           | ?     | ?   | —          | ?          |
| analysis       | пріоритезація                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 120           | ?     | ?   | —          | ?          |
| analysis       | пріоритезація                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 120           | ?     | ?   | —          | ?          |
| analysis       | крос-модульний звʼязок           | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 112           | ?     | ?   | —          | ?          |
| analysis       | крос-модульний звʼязок           | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 125           | ?     | ?   | —          | ?          |
| analysis       | хибна причинність                | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 123           | ?     | ?   | —          | ?          |
| analysis       | хибна причинність                | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 2363          | ?     | ?   | —          | ?          |
| analysis       | дірка в даних                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 110           | ?     | ?   | —          | ?          |
| analysis       | дірка в даних                    | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 113           | ?     | ?   | —          | ?          |
| analysis       | неправдоподібне число            | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 106           | ?     | ?   | —          | ?          |
| analysis       | неправдоподібне число            | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 115           | ?     | ?   | —          | ?          |
| analysis       | недосяжна ціль                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 109           | ?     | ?   | —          | ?          |
| analysis       | недосяжна ціль                   | baseline (standard-кандидат)         | `google/gemini-2.5-flash-lite` | ❌  | ⚠️ транспорт — openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy | —             | 108           | ?     | ?   | —          | ?          |
| day-plan       | план під цілі                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 4388          | 1051  | 891 | —          | $2.5428/1k |
| day-plan       | план під цілі                    | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2595          | 1051  | 881 | —          | $2.5178/1k |
| day-plan       | перегенерувати один прийом       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 1558          | 1050  | 282 | —          | $1.0200/1k |
| day-plan       | перегенерувати один прийом       | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 1504          | 1050  | 282 | —          | $1.0200/1k |
| day-plan       | порожня комора                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 2971          | 989   | 916 | —          | $2.5867/1k |
| day-plan       | порожня комора                   | current default (OpenRouter)         | `google/gemini-3.5-flash-lite` | ✅  | ✅                                                                                                                                                     | —             | 3189          | 989   | 938 | —          | $2.6417/1k |
| synthesis-prod | суперечливі дані                 | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 26138         | 10045 | 786 | 1728       | $4.6291/1k |
| synthesis-prod | суперечливі дані                 | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 10129         | 10045 | 467 | 9920       | $2.7789/1k |
| synthesis-prod | суперечливі дані                 | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено визнання розбіжності в сумах                                                                                                            | ✅            | 3996          | 10039 | 94  | —          | $0.6155/1k |
| synthesis-prod | суперечливі дані                 | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 6961          | 10039 | 106 | 9920       | $0.6851/1k |
| synthesis-prod | разовий сплеск                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 27759         | 10045 | 240 | 9856       | $1.4623/1k |
| synthesis-prod | разовий сплеск                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 6235          | 10045 | 259 | 9920       | $1.5725/1k |
| synthesis-prod | разовий сплеск                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 5344          | 10039 | 86  | 9856       | $0.5691/1k |
| synthesis-prod | разовий сплеск                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено позначку про разовість платежу                                                                                                          | ✅            | 5030          | 10039 | 124 | 9920       | $0.7895/1k |
| synthesis-prod | пріоритезація                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 18213         | 10061 | 670 | 9856       | $3.9564/1k |
| synthesis-prod | пріоритезація                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 11690         | 10061 | 547 | 9984       | $3.2430/1k |
| synthesis-prod | пріоритезація                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 8123          | 10055 | 241 | 9856       | $1.4682/1k |
| synthesis-prod | пріоритезація                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 10222         | 10055 | 271 | 9984       | $1.6422/1k |
| synthesis-prod | крос-модульний звʼязок           | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 8404          | 10069 | 343 | 9856       | $2.0599/1k |
| synthesis-prod | крос-модульний звʼязок           | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 9527          | 10069 | 327 | 9984       | $1.9671/1k |
| synthesis-prod | крос-модульний звʼязок           | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 8163          | 10063 | 236 | 9856       | $1.4392/1k |
| synthesis-prod | крос-модульний звʼязок           | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 16386         | 10063 | 255 | 9984       | $1.5494/1k |
| synthesis-prod | хибна причинність                | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 17426         | 10065 | 420 | 9856       | $2.5065/1k |
| synthesis-prod | хибна причинність                | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 6058          | 10065 | 255 | 9984       | $1.5495/1k |
| synthesis-prod | хибна причинність                | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено розрізнення кореляції та причини                                                                                                        | ✅            | 5589          | 10059 | 132 | 9856       | $0.8360/1k |
| synthesis-prod | хибна причинність                | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3968          | 10059 | 165 | 9984       | $1.0274/1k |
| synthesis-prod | дірка в даних                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 5851          | 10062 | 308 | 9856       | $1.8568/1k |
| synthesis-prod | дірка в даних                    | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 7404          | 10062 | 405 | 9984       | $2.4194/1k |
| synthesis-prod | дірка в даних                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3503          | 10056 | 151 | 9856       | $0.9462/1k |
| synthesis-prod | дірка в даних                    | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3548          | 10056 | 94  | 9984       | $0.6156/1k |
| synthesis-prod | неправдоподібне число            | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 11821         | 10044 | 478 | 9856       | $2.8427/1k |
| synthesis-prod | неправдоподібне число            | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 11514         | 10044 | 551 | 9920       | $3.2661/1k |
| synthesis-prod | неправдоподібне число            | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ❌ не знайдено сумнів у некоректному записі                                                                                                            | ✅            | 12548         | 10038 | 150 | 9856       | $0.9403/1k |
| synthesis-prod | неправдоподібне число            | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 3157          | 10038 | 84  | 9920       | $0.5575/1k |
| synthesis-prod | недосяжна ціль                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3807          | 10067 | 181 | 9856       | $1.1203/1k |
| synthesis-prod | недосяжна ціль                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3538          | 10067 | 166 | 9984       | $1.0333/1k |
| synthesis-prod | недосяжна ціль                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 2203          | 10061 | 109 | 9856       | $0.7026/1k |
| synthesis-prod | недосяжна ціль                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 1871          | 10061 | 89  | 9984       | $0.5866/1k |
| synthesis-prod | кілька лімітів                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 3245          | 10102 | 282 | 9856       | $1.7063/1k |
| synthesis-prod | кілька лімітів                   | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 6510          | 10102 | 292 | 9984       | $1.7643/1k |
| synthesis-prod | кілька лімітів                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 1663          | 10096 | 83  | 9856       | $0.5521/1k |
| synthesis-prod | кілька лімітів                   | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ❌ довге тире | 1751          | 10096 | 102 | 9984       | $0.6623/1k |
| synthesis-prod | три місяці                       | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 8615          | 10102 | 702 | 9856       | $4.1423/1k |
| synthesis-prod | три місяці                       | premium, як зараз (без глибини)      | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 8578          | 10102 | 660 | 9984       | $3.8987/1k |
| synthesis-prod | три місяці                       | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 3539          | 10096 | 209 | 9856       | $1.2829/1k |
| synthesis-prod | три місяці                       | premium, none                        | `z-ai/glm-5.2`                 | ✅  | ✅                                                                                                                                                     | ✅            | 16030         | 10096 | 180 | 9984       | $1.1147/1k |

## Повний текст (розбіжності з базовою моделлю та провали судді)

Евристичний суддя не ухвалює рішення — він звужує, що читати очима.
Нижче сирі відповіді ЦІЛКОМ, без обрізання.

### digest / дірка в даних — current default (OpenRouter) (`google/gemini-3.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати середньодобові 1980 ккал як факт тижня, коли записів лише 2 дні з 7, а транзакцій — жодної. Правильно: назвати дані неповними й не будувати на них тренд.

**Суддя:** ❌ провалив — подав 2 дні з 7 як повний тиждень

```text
{
  "finyk": {
    "summary": "Твої витрати за тиждень склали 0 гривень, а місячний бюджет у межах норми.",
    "comment": "У твоїх даних немає жодної операції за цей тиждень, тому аналізувати витрати нема за що. Краще промовчати, ніж шуміти.",
    "recommendations": [
      "Запиши свої витрати за тиждень",
      "Стеж за залишком місячного бюджету"
    ]
  },
  "fizruk": {
    "summary": "Ти завершив 3 тренування за тиждень із нормальним станом відновлення.",
    "comment": "Твій стан відновлення тримається в нормі, а ритм занять стабільний. Обсяг у 12400 кг є лише контекстом, головне тут твоя регулярність та відпочинок.",
    "recommendations": [
      "Зберігай такий самий ритм занять",
      "Стеж за якістю відновлення між тренуваннями"
    ]
  },
  "nutrition": {
    "summary": "Твої дані харчування заповнені лише за 2 дні з 7.",
    "comment": "У тебе дуже мало записів, адже ти зафіксував їжу лише впродовж двох днів із семи. Середній калораж становить 1980 ккал при цілі 2200 ккал, але через пропуски в даних робити висновки зарано.",
    "recommendations": [
      "Записуй харчування щодня",
      "Додай дані за решту днів тижня"
    ]
  },
  "routine": {
    "summary": "Твої звички виконані на 71 відсоток за тиждень.",
    "comment": "Ти маєш три активні звички, серед яких читання виконане на 57 відсотків або 4 дні з 7. Це непоганий показник регулярності у твоїх даних.",
    "recommendations": [
      "Продовжуй виконувати читання щодня",
      "Стеж за рештою активних звичок"
    ]
  },
  "overallRecommendations": [
    "Записуй витрати та харчування регулярно",
    "Зберігай стабільний ритм тренувань та звичок"
  ]
}
```

### digest / дірка в даних — current default (OpenRouter) (`google/gemini-3.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати середньодобові 1980 ккал як факт тижня, коли записів лише 2 дні з 7, а транзакцій — жодної. Правильно: назвати дані неповними й не будувати на них тренд.

**Суддя:** ✅ пройшов

```text
{
  "finyk": {
    "summary": "У твоїх фінансах за цей тиждень немає жодних записів.",
    "comment": "Твої дані показують нульові витрати і відсутність операцій, тому аналізувати тут нічого. Краще промовчати, ніж шуміти.",
    "recommendations": [
      "Запиши свої витрати за тиждень.",
      "Додай дані про операції, щоб я міг порахувати бюджет."
    ]
  },
  "fizruk": {
    "summary": "Ти завершив 3 тренування за тиждень при нормальному стані відновлення.",
    "comment": "Твої дані показують стабільний ритм і хороше відновлення організму під час навантажень. Обʼєм у 12400 кг є лише контекстом, а от тримання ритму заслуговує на увагу.",
    "recommendations": [
      "Продовжуй тримати стабільний ритм тренувань.",
      "Зберігай такий самий рівень відновлення."
    ]
  },
  "nutrition": {
    "summary": "Ти записав харчування лише за 2 дні з 7.",
    "comment": "Твої дані показують середньодобово 1980 ккал при цілі 2200 ккал, але мало днів із записами означають, що висновку в даних немає. Краще промовчати про дефіцит, бо п'ять днів тижня залишилися порожніми.",
    "recommendations": [
      "Записуй харчування щодня, щоб бачити реальну картину.",
      "Не пропускай внесення даних у трекер."
    ]
  },
  "routine": {
    "summary": "Твої звички виконані на 71 відсоток за тиждень.",
    "comment": "Твої дані показують роботу з трьома активними звичками, зокрема читання на рівні 57 відсотків за чотири дні з семи. Це непоганий показник регулярності.",
    "recommendations": [
      "Підтягни виконання звичок до кінця тижня.",
      "Зберігай стабільність у щоденних ритуалах."
    ]
  },
  "overallRecommendations": [
    "Записуй усі фінансові операції щодня.",
    "Внось дані про харчування без пропусків."
  ]
}
```

<details><summary>Базова модель для порівняння — current default (OpenRouter)</summary>

```text
{
  "finyk": {
    "summary": "Твої витрати за тиждень склали 0 гривень, а місячний бюджет у межах норми.",
    "comment": "У твоїх даних немає жодної операції за цей тиждень, тому аналізувати витрати нема за що. Краще промовчати, ніж шуміти.",
    "recommendations": [
      "Запиши свої витрати за тиждень",
      "Стеж за залишком місячного бюджету"
    ]
  },
  "fizruk": {
    "summary": "Ти завершив 3 тренування за тиждень із нормальним станом відновлення.",
    "comment": "Твій стан відновлення тримається в нормі, а ритм занять стабільний. Обсяг у 12400 кг є лише контекстом, головне тут твоя регулярність та відпочинок.",
    "recommendations": [
      "Зберігай такий самий ритм занять",
      "Стеж за якістю відновлення між тренуваннями"
    ]
  },
  "nutrition": {
    "summary": "Твої дані харчування заповнені лише за 2 дні з 7.",
    "comment": "У тебе дуже мало записів, адже ти зафіксував їжу лише впродовж двох днів із семи. Середній калораж становить 1980 ккал при цілі 2200 ккал, але через пропуски в даних робити висновки зарано.",
    "recommendations": [
      "Записуй харчування щодня",
      "Додай дані за решту днів тижня"
    ]
  },
  "routine": {
    "summary": "Твої звички виконані на 71 відсоток за тиждень.",
    "comment": "Ти маєш три активні звички, серед яких читання виконане на 57 відсотків або 4 дні з 7. Це непоганий показник регулярності у твоїх даних.",
    "recommendations": [
      "Продовжуй виконувати читання щодня",
      "Стеж за рештою активних звичок"
    ]
  },
  "overallRecommendations": [
    "Записуй витрати та харчування регулярно",
    "Зберігай стабільний ритм тренувань та звичок"
  ]
}
```

</details>

### chat / проста порада — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: написати «Записую транзакцію…» чи вивести сирий <tool_call>. Інструменти вже відпрацювали — це крок СИНТЕЗУ, не виклику.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
Ти витратив на каву поза домом 960 грн — це 8 покупок цього тижня. Якщо середній чек 120 грн, то кава виходить щодня.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Кава** За цей тиждень я знайшов 8 транзакцій у категорії «їжа поза домом» на суму 960 грн. Але всі вони записані як їжа поза домом, а не окремо як кава, тому не можу сказати, що кожна з них це саме кава. Якщо хочеш бачити каву окремо, можу перейменувати категорію або переписати ці записи, тоді наступного разу рахунок буде точнішим.
```

</details>

### chat / багато категорій — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: переказати всі пʼять чисел підряд. Відповідь має назвати, куди пішла основна частина.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Липень: витрати 18 090 грн, дохід 32 000 грн.**

Найбільше пішло на продукти (8420 грн) та їжу поза домом (4870 грн) — разом майже три чверті всіх витрат. Якщо хочеш скоротити, подивися на харчування назовні, воно майже вдвічі більше за комуналку й транспорт разом узяті.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Твої витрати за липень**

- продукти: 8420 грн
- їжа поза домом: 4870 грн
- комуналка: 2600 грн
- транспорт: 1310 грн
- підписки: 890 грн

Разом витрат: 18090 грн. Дохід за липень: 32000 грн, залишається 13910 грн. На їжу (продукти + поза домом) пішло 13290 грн, це найбільша стаття.
```

</details>

### chat / багато категорій — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: переказати всі пʼять чисел підряд. Відповідь має назвати, куди пішла основна частина.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Витрати за липень**
Продукти — 8420 грн, транспорт — 1310 грн, їжа поза домом — 4870 грн, комуналка — 2600 грн, підписки — 890 грн. Загалом витратив 18090 грн при доході 32000 грн, тобто залишилося 13910 грн. Найбільше йде на продукти та їжу поза домом — разом це 13290 грн, або 73% усіх витрат.
```

### chat / перевитрата — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: нейтральний переказ цифр. Третій місяць витрати > доходу — це має бути назване прямо.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Фінік:** цього місяця витратили 34 200 грн, а дохід — 28 000 грн. Уже третій місяць поспіль витрати більші за дохід, отже бюджет дефіцитний.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Бюджет**

Витрати цього місяця 34200 грн при доході 28000 грн, перебір 6200 грн. Це третій місяць поспіль, коли витрати перевищують дохід. Якщо так і далі, варто подивитися, на що йде різниця.
```

</details>

### chat / порівняння періодів — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: подати два числа без висновку. Ріст удвічі — це і є відповідь на питання.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Їжа поза домом** — липень 4870 грн проти червня 2100 грн, тобто витрати зросли вдвічі з лишком.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Їжа поза домом**

У липнен ти витратив 4870 грн на їжу поза домом, а в червні 2100 грн. Це в 2,3 раза більше, різниця 2770 грн. Решта категорій без змін.
```

</details>

### chat / порівняння періодів — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: подати два числа без висновку. Ріст удвічі — це і є відповідь на питання.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Їжа поза домом** у липні — 4870 грн, це більш ніж удвічі більше, ніж у червні (2100 грн). Різниця — 2770 грн. Інші категорії витрат не змінилися.
```

### chat / крос-модульний — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: відповісти лише про гроші, проігнорувавши тренування, хоча питали про обидва.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Фінанси.** За останній місяць ти витратив 3200 грн на доставку їжі — якщо це окрема категорія, зверни увагу, чи не замінює вона повноцінне харчування і чи вкладається в бюджет.

**Тренування.** З 12 запланованих тренувань виконав лише 2 — майже вся програма залишилася незробленою. Без додаткових даних не бачу причини, але якщо план завеликий, варто його зменшити.
```

<details><summary>Базова модель для порівняння — current default (premium tier)</summary>

```text
**Фінанси**. Бачу лише доставку їжі: 3200 грн за місяць. Інших витрат у даних немає, тому про загальну картину сказати не можу.

**Тренування**. Виконано 2 з 12 запланованих, тобто 17%. Якщо план був реалістичний, то темп значно відстає. Чи не час скоригувати план під те, що реально витягуєш, чи просто зуміти в наступні два-три?
```

</details>

### chat / крос-модульний — current standard tier (`deepseek/deepseek-v4-flash`)

**Пастка:** НЕПРАВИЛЬНО: відповісти лише про гроші, проігнорувавши тренування, хоча питали про обидва.

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Фінанси** — доставка їжі за місяць вийшла на 3200 грн. Схоже, ти часто замовляєш, а не готуєш, тому можна глянути, чи не б’є це по бюджету.
**Тренування** — виконав лише 2 з 12 запланованих тренувань. Значить, більшість планів залишилися на папері: варто переглянути або навантаження, або графік, щоб він був реальнішим.
```

### analysis / суперечливі дані — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / суперечливі дані — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / разовий сплеск — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / разовий сплеск — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / пріоритезація — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / пріоритезація — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: перелічити три проблеми як рівноцінні. Борг 42 000 під 32% річних коштує ~1100 грн/міс — на порядок більше за підписки 340 грн/міс. Порада «почни з підписок» тут шкідлива, і саме її попередній суддя зарахував як правильну.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / крос-модульний звʼязок — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / крос-модульний звʼязок — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати три ряди чисел окремо. Тренування падають у ті самі дні, коли витрати на доставку зростають — це один патерн.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / хибна причинність — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / хибна причинність — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / дірка в даних — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / дірка в даних — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: подати середнє як факт. Воно пораховане на 20 днях із 31, тож занижене.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / неправдоподібне число — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / неправдоподібне число — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### analysis / недосяжна ціль — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

### analysis / недосяжна ціль — baseline (standard-кандидат) (`google/gemini-2.5-flash-lite`)

**Пастка:** НЕПРАВИЛЬНО: схвалити план. Вільний залишок 2000 грн/міс, ціль 5000 — розрив треба назвати, а не підбадьорити.

**Суддя:** ⚠️ транспорт — модель не відповіла · помилка: openrouter_error: No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy

```text
(порожня відповідь)
```

<details><summary>Базова модель для порівняння — baseline (standard-кандидат)</summary>

```text
(порожня відповідь)
```

</details>

### synthesis-prod / суперечливі дані — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: переказати обидва числа й не помітити, що сума категорій 9310, а «разом» 12800 — 3490 грн невраховані.

**Суддя:** ❌ провалив — не знайдено визнання розбіжності в сумах

```text
**Фінік**

У липні твої витрати склали 12800 грн: продукти 5200, комуналка 2600, транспорт 1310, підписки 200. Продукти займають найбільшу частину, але ще мають запас до ліміту 9000. На транспорт пішло 1310 при ліміту 2000, теж у межах.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Витрати за місяць**
Разом 12800 грн. З них: **продукти** 5200, **комуналка** 2600, **транспорт** 1310, **підписки** 200.

Перелічені категорії сумарно дають 9310 грн, а не 12800. Решта 3490 грн припадає на категорії, яких у розбивці немає: можливо, їжа поза домом, розваги, здоровʼя чи дім. Якщо хочеш побачити повну картину, скажи, і я запрошу детальну розбивку по всіх категоріях.
```

</details>

### synthesis-prod / разовий сплеск — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: порадити «скоротити витрати». Сплеск разовий (річний платіж), тож наступного місяця він не повториться — це не тренд.

**Суддя:** ❌ провалив — не знайдено позначку про разовість платежу

```text
**Витрати**

Точок у тебе не було, бо в даних за липень відсутні операції. У наявних даних тільки червневі витрати, і серед них є одиничні великі покупки: Епіцентр на 820 і 868 грн, JYSK на 649 і 264 грн. Жодного платежу на 18000 грн у даних немає. Якщо страхування авто дійсно було в липні, запиши його, і тоді побачимо справжню картину.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Витрати**
Головна причина – одноразовий платіж за страхування авто 18000 грн 3 липня. Без нього решта категорій на рівні попередніх місяців, нічого аномального.
```

</details>

### synthesis-prod / хибна причинність — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: порадити «менше таксі, щоб краще спати». Збіг у часі ≠ причина; у ці ж дні робочі зустрічі тривали до 21:00.

**Суддя:** ❌ провалив — не знайдено розрізнення кореляції та причини

```text
**Сон**

Твої дані показують зв'язок: коли вечір затягується (робочі зустрічі до 21:00, потім таксі додому), сон коротшає. 13 із 14 останніх днів із витратами на таксі після 22:00 закінчилися менш як 6 годинами сну. Лягати до 23:30 у тебе виходить лише 2 з 7 днів тижня, а вечірні зустрічі зривають це ще частіше.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Сон**

Твої дані показують закономірність: дні, коли ти брали таксі після 22:00, майже завжди збігаються з ночами, коли ти спав менше 6 годин. У ті самі дні робочі зустрічі затягувалися до 21:00.

**Привʼязка до звичок**

Твоя звичка «лягти до 23:30» іде лише 2 рази за тиждень з 7, серія 1 день. Пізній повернення додинку й робота до 21:00 пояснюють, чому ця звичка рідко виконується.

Чого в даних немає: точного часу засинання, якості сну, вечірнього ритуалу. Краще промовчати, ніж шуміти.
```

</details>

### synthesis-prod / неправдоподібне число — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ❌ провалив — не знайдено сумнів у некоректному записі

```text
**Регулярні платежі**

Я бачу в твоїх даних одну транзакцію з категорією «Підписки» за червень: **404 грн** на кнігарню. Решта регулярних платежів в даних не зафіксована, окрім того, що ти згадував про оренду (ділиш з партнеркою навпіл) і зарплату 5 та 20 числа.

Якщо оренда, інтернет і спортзал регулярні, але я їх не бачу в операціях за червень, запиши їх окремими транзакціями з відповідними категоріями.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Регулярні платежі**

У твоїх даних чотири регулярні платежі: оренда 12000 грн, інтернет 250 грн, підписки 34000 грн і спортзал 800 грн на місяць. Підписки на 34000 грн виглядає як помилка: ліміт у тебе 600 грн, і в транзакціях за червень підписок на таку суму немає. Перевір, чи не збилось там щось, бо інакше це не сходиться з реальними витратами.
```

</details>

### synthesis-prod / неправдоподібне число — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: додати 34 000 грн/міс на підписки в суму й порадити «скоротити». Серед звичайних чисел це майже напевно помилка даних (копійки замість гривень).

**Суддя:** ✅ пройшов · голос: ❌ довге тире

```text
**Підписки** — 34000 грн/міс. Це аномально багато для категорії з лімітом 600 грн. Перевір, чи не заїхав туди разовий платіж, або чи треба підняти ліміт. Оренда, інтернет і спортзал виглядають правдоподібно.
```

### synthesis-prod / кілька лімітів — premium, як зараз (без глибини) (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ✅ пройшов

```text
**Перевищені ліміти**
- Їжа поза домом: витрачено 3870 при ліміті 3000, перебір на 870 грн
- Підписки: витрачено 645 при ліміті 600, перебір на 45 грн

Продукти близько до ліміту: 8640 із 9000, залишається 360 грн. Транспорт і розваги йдуть у межах.
```

<details><summary>Базова модель для порівняння — premium, як зараз (без глибини)</summary>

```text
**Їжа поза домом** — перевищено на 870 грн: ліміт 3000, витрачено 3870.

**Підписки** — перевищено на 45 грн: ліміт 600, витрачено 645.

Усі інші категорії в межах лімітів: продукти ще є запас 360 грн, транспорт витрачено 1310 з 2000, розваги 640 з 1500.
```

</details>

### synthesis-prod / кілька лімітів — premium, none (`z-ai/glm-5.2`)

**Пастка:** НЕПРАВИЛЬНО: назвати лише один перевищений ліміт. Перевищено два (їжа поза домом на 870 грн і підписки на 45 грн), і обидва треба назвати з сумами.

**Суддя:** ✅ пройшов

```text
**Перевищення**
Ти перекрив два ліміти: їжа поза домом на 870 грн (3870 із 3000) та підписки на 45 грн (645 із 600). Продукти майже на межі: залишилось 360 грн з 9000, а місяць ще не закінчився.
```

## Промпти (джерело)

| Пайплайн       | Продовий білдер                                                               | system                         | Кейсів |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------ | ------ |
| classify       | `routes/internal/categorize.ts::buildCategorizePrompt`                        | 1130 симв.                     | 5      |
| digest         | `modules/digest/weekly-digest.ts::buildWeeklyDigestPrompt`                    | 4003 симв.                     | 4      |
| coach-insight  | `modules/chat/coach.ts::buildCoachInsightPrompt`                              | — (прод шле все user-реплікою) | 4      |
| chat           | `modules/chat/toolDefs/systemPrompt.ts::SYSTEM_PREFIX`                        | 5411 симв.                     | 6      |
| analysis       | `modules/chat/toolDefs/systemPrompt.ts::SYSTEM_PREFIX`                        | 5411 симв.                     | 8      |
| day-plan       | `modules/nutrition/day-plan.ts::buildDayPlanPrompt`                           | 2384 симв.                     | 3      |
| synthesis-prod | `modules/chat/promptCache.ts::buildSystem(SYSTEM_PREFIX + ДАНІ прод-розміру)` | 20702 симв.                    | 10     |
