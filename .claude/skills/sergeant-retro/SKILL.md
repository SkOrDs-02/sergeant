---
name: sergeant-retro
description: "Use when the owner asks for a retro of a Sergeant session: turn agent mistakes into a lint, test or hook first, a doc rule last. Proposes only; UA: ретро, розбір сесії, що покращити після сесії."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Ретро сесії

Мета: щоб та сама помилка не повторилась у наступній сесії. Результат це пропозиції, правки лише після «ок» власника.

## 1. Факти

Візьми поточну сесію або ту, яку назвав власник. Випиши лише те, що справді сталося: виправлення від власника, червоні чеки, повторні спроби, довгі пошуки, відкочені правки. До кожного факту цитата або команда з виводом. Нема доказу, нема пункту.

## 2. Куди це лягає

Для кожного факту перший варіант, який спрацює:

1. **Перевірка вже є, але не спрацювала.** Подивись `package.json`, `.husky/`, `.github/workflows/ci.yml`, `packages/eslint-plugin-sergeant-design/`. Знахідка тоді «чому промовчала», а не нова перевірка.
2. **Механічне порушення** (заборонений виклик, форма імпорту, місце файлу): правило лінту, тест або хук.
3. **Потрібне судження рецензента**: рядок у [`REVIEW.md`](../../../REVIEW.md).
4. **Агент довго шукав**: посилання в модульному скілі або surface `AGENTS.md`.
5. **Вподобання чи рішення власника**: [`memanto-capture`](../memanto-capture/SKILL.md).

Кореневий `AGENTS.md` і `CLAUDE.md` останні в черзі: їх читає кожна сесія. Правило, яке нічого не змінює в поведінці, пропонуй видалити.

## 3. Звіт

До п'яти пунктів, від найдорожчої помилки: факт із доказом, куди лягає, найменша зміна, ціна. Якщо сесія пройшла чисто, один рядок про це.

Зміни до скілів веде `.agents/skills/sergeant-writing-skills/SKILL.md`. Каталог: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
