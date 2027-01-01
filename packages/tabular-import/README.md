# @sergeant/tabular-import

> **Last touched:** 2026-09-06 by @Skords-01. **Next review:** 2026-12-17.
> **Status:** Active

Спільний шар читання табличних файлів — pure TypeScript, без React і без DOM. Виріс із дублікатів у імпортерах finyk (виписки банків) та fizruk (експорти трекерів) і винесений окремим пакетом у [#1001](https://github.com/SkOrDs-02/sergeant/pull/1001).

## Що всередині

- **`csvParser`** — розбір CSV з автовизначенням роздільника та лапок.
- **`xlsxGrid`** — читання `.xlsx` у прямокутну сітку рядків (через `zipReader`).
- **`htmlTableGrid`** — витяг `<table>` з HTML-експортів у ту саму сітку.
- **`tabularFile`** — фасад: визначає формат за вмістом/розширенням і віддає уніфіковану сітку.
- **`zipReader`** — мінімальний ZIP-читач для `.xlsx` без зовнішніх залежностей.
- **`__fixtures__/makeXlsx`** — генератор тестових `.xlsx` (експортується для тестів консумерів).

## Використання

```ts
import { gridFromTabularFile, tokenizeCsv } from "@sergeant/tabular-import";
```

Консумери: `apps/server/src/modules/finyk/import/*` (виписки), імпорт зовнішніх трекерів fizruk ([спека](../../docs/work/specs/import-external-trackers.md)).

## Команди

Усі скрипти `package.json`; з кореня — `pnpm --filter @sergeant/tabular-import <script>`.

```bash
pnpm --filter @sergeant/tabular-import typecheck      # TypeScript
pnpm --filter @sergeant/tabular-import lint           # ESLint
pnpm --filter @sergeant/tabular-import test           # Vitest
pnpm --filter @sergeant/tabular-import test:watch     # Vitest у watch-режимі
pnpm --filter @sergeant/tabular-import test:coverage  # Vitest з покриттям
```

Звіт `coverage/coverage-summary.json` входить у спільний артефакт CI.
Поріг покриття рядків (98%) береться з
[`coverage-thresholds.json`](../../coverage-thresholds.json). Вимірювання охоплює
вихідні файли під `src/`, за винятком тестів і тестових фікстур.
