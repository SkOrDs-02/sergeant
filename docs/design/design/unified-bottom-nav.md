# Unified Bottom Navigation

> **Last touched:** 2026-12-24 by @claude (форма за мовою H: підписи видимі, активний таб чорнилом). **Next review:** 2027-03-24.
> **Status:** Active — **form unified**. `HubBottomNav` і `ModuleBottomNav` ділять один shell.

> **TL;DR:** Хаб і чотири модулі мають одну нижню навігацію. Панель притиснута до низу екрана, непрозора, з лінією зверху. Підпис під іконкою видно завжди. Активний таб показують чорнило й вага, без пігулки й кольору модуля.

## Чому

1. **Когнітивне навантаження.** Hybrid змушував юзера читати нав один раз
   зверху вниз (у хабі) і один раз знизу вгору (у модулі). Bottom-only =
   одна m.m. від thumb-a до всіх навігаційних цілей.
2. **Consistency контракт.** `HubTabs` і `ModuleBottomNav` дрейфували по
   висоті й активному індикаторі. Уніфікація через спільну форму.
3. **Безпечність зони пальця.** За iOS/Material 3 guidelines основна
   навігація має жити в thumb-zone — нижня третина екрану.

## Layout contract (hub shell)

```
<div h-dvh flex flex-col overflow-hidden safe-area-pt>
  <SkipLink />
  <HintsOrchestrator />
  <OfflineBanner />
  <HubHeader />            ← safe-area-top власним inline style
  <HubMainContent />       ← flex-1 overflow-y-auto
  <HubBottomNav />         ← shrink-0 safe-area-pb; мін. 60/64 px (росте з текстом)
  <ActiveWorkoutBanner />  ← bottom: 5.25rem + safe-area (над bottom-nav)
  <HubModals />
</div>
```

**Правила:**

- `h-dvh overflow-hidden` на wrapper — не `min-h-dvh`, інакше весь екран
  прокручується замість внутрішнього `HubMainContent`.
- `safe-area-pt` на wrapper (не `safe-area-pt-pb`), бо `HubBottomNav` сам
  додає `safe-area-pb` — інакше подвоюємо iOS inset.
- `ActiveWorkoutBanner` вже має `bottom: 5.25rem` (84 px), що вище
  60-64 px нав-бару; `rem` росте разом із текстом, як і нав. Без змін.
- Висота треку нав-бару — **мінімум** (`min-h-[60px]`, `pointer-coarse:min-h-[64px]`),
  а не фіксована: при 200% кореневого тексту підпис активного таба вищий за 60 px
  і раніше зрізався до 0-20 px (`tests/a11y/low-vision.spec.ts`). На 100% тексту
  нав рівно 60/64 px. Усе, що стоїть НАД навом, читає виміряне
  `--sgt-bottom-nav-inset` (`useBottomInsetVar`), а 60/64 лишає нижньою межею
  через `max()` — не хардкодь висоту нава.

## `HubBottomNav` і `ModuleBottomNav`

| Що             | Контракт для обох                                                                    |
| -------------- | ------------------------------------------------------------------------------------ |
| Оболонка       | `bottom-nav-shell border border-line bg-panel`: на всю ширину, прямі кути, без тіні  |
| Активний таб   | `text-text` і більша вага; неактивний `text-subtle`                                  |
| Підпис         | Видимий завжди, має вміщатись на 320 і 393 px (`tests/mobile/nav-label-fit.spec.ts`) |
| Висота треку   | Мінімум 60 px, 64 px на сенсорі                                                      |
| Клавіатура     | `tablist` з ArrowLeft / Right / Home / End                                           |
| Нижній відступ | `bottom-nav-shell` сам додає `safe-area-pb`                                          |

Кольором модуль представляють дані й hero, навігація нейтральна.

## Тестовий рецепт

- `pnpm --filter @sergeant/web exec vitest run src/core/app/HubBottomNav.test.tsx` → 7 тестів (3 таби, showReports toggle, tablist semantics, storage flag).
- Manual: на мобільному — нав лишається фіксованим при скролі контенту.
- A11y: всі таби мають `role="tab"`, `aria-selected`, `aria-controls`.

## Міграційний guidance

PR 5.2 видалив `HubTabs.tsx`. Якщо якийсь сторонній компонент посилався
на `HubTabs` (зовнішні stories, snapshot-и, тощо) — замінити на
`HubBottomNav` з тим самим API:

```diff
- import { HubTabs } from "@core/app/HubTabs";
+ import { HubBottomNav } from "@core/app/HubBottomNav";
- <HubTabs hubView={view} onChange={setView} showReports={hasEntries} />
+ <HubBottomNav hubView={view} onChange={setView} showReports={hasEntries} />
```

`hubView`, `onChange`, `showReports` — API-compatible.

## Anti-patterns

```tsx
// ❌ Додавати сторонні «top tabs» поруч з bottom-nav.
<HubHeader />
<SomeCustomTabStrip />   // ← візуальний гібрид знову
<HubMainContent />
<HubBottomNav />

// ✅ Якщо треба глобальний switcher — додати як окремий item у HubBottomNav
//    або окремим <select> у HubHeader.
```

```tsx
// ❌ Дублікувати `safe-area-pb` на wrapper і на nav.
<div className="safe-area-pt-pb">
  <HubBottomNav /> // ← також додає safe-area-pb → подвійний padding на iOS
</div>

// ✅ Wrapper має `safe-area-pt`, nav сам відповідає за свій `safe-area-pb`.
```

## Related docs

- `docs/design/design/module-accent.md` — `--module-accent` CSS var, як модулі
  оголошують свій ambient brand color.
- `apps/web/src/shared/components/ui/ModuleBottomNav.tsx` — sibling
  nav для модулів.
