---
name: sergeant-tech-debt
description: "Use when reducing technical debt, cleaning dead code with Knip, lowering ESLint baseline violations, or tackling Hard Rule #18 (module-size) refactor sprints in Sergeant; UA: технічний борг, dead code, рефакторинг."
lang: en
lang-reason: Agent-runtime SKILL — body kept EN to maximize tool-calling stability across LLM providers (Anthropic, OpenAI, etc.) whose attention bias toward English persists in tool-routing decisions even when prompts are bilingual. The bilingual trigger phrase lives in `description:` so UA-only chat routing still resolves the right SKILL.
---

# Technical Debt у Sergeant

Technical debt in Sergeant has a taxonomy: the **17 active hard rules** (numbered up to #26 — nine were retired by [ADR-0081](../../../docs/governance/adr/0081-repository-simplification.md), so the count and the highest number deliberately disagree) define what "correct" looks like, and `eslint.baseline.js` + Knip + module-size metrics track how far current code deviates from that standard. Use these tools — not intuition — to prioritize debt work.

## Debt inventory tools

### 1. ESLint baseline (`eslint.baseline.js`)

`eslint.baseline.js` is the shared flat-config slice consumed by the root `eslint.config.js` (stack-pulse PR-31 phase-1 extraction) — it holds the monorepo-wide rule set, not a list of grandfathered violations.

```bash
pnpm lint                                   # full gate: a long `&&` chain of ~70 checks, ESLint is only one link
turbo run lint -- --fix                     # auto-fix across workspaces
pnpm --filter @sergeant/web lint --fix      # auto-fix one workspace
```

> ⚠️ **Never `pnpm lint --fix`.** Root `lint` is a `&&`-chain, so pnpm appends `--fix` to the **last** command in the chain (a `node --test` script), not to ESLint. It looks like it worked and fixes nothing.

All react-hooks v7 rules (`set-state-in-effect`, `preserve-manual-memoization`, `purity`, `refs`, `immutability`, `static-components`, `use-memo`) are enforced as `error` — Initiative 0021 closed 2026-07-10 (PR #177) after clearing the monorepo. Do not downgrade a rule in `eslint.baseline.js` to silence a finding; fix the code. If a rule genuinely needs a scoped exception, use a file-scoped override with an inline justification.

### 2. Dead code (Knip)

```bash
pnpm knip          # find unused exports, files, and deps across all workspaces
```

Knip covers all 5 apps (`web`, `landing`, `server`, `mobile`, `mobile-shell`) and `packages/`. Setting `ignoreExportsUsedInFile: true` suppresses same-file re-exports as false positives.

Before deleting a Knip finding, apply lifecycle marker guards per `docs/start/instructions/cleanup-dead-code.md`:

| Marker | Action |
|---|---|
| `@scaffolded` | DO NOT delete — intentional infrastructure |
| `@deprecated` + `@removeBy <date>`, date not yet reached | Defer until the date; do not delete early |
| Added < 90 days ago, no marker | Add `@deprecated` + `@removeBy` marker; do not delete |
| No marker, no consumers, untouched > 12 months | Safe to delete after full monorepo grep |

Full monorepo verification before any deletion:

```bash
grep -rn "<symbol>" --include="*.{ts,tsx,js,jsx,mjs,cjs,json,md}" .
```

### 3. Module size (Hard Rule #18 — `lint-enforced-convention`)

Hard Rule #18 sets `max-lines: 600` for **`apps/web` TS/TSX *and* `apps/server` TS/JS** files as a permanent lint-enforced ESLint rule (promoted after initiative 0001 closed; allowlist removed). Auditing only web under-reports the debt by an entire surface.

When a file exceeds 600 lines, decompose by extracting a focused concern — a custom hook, a utility function, a sub-component, or (on the server) one more flat use-case file in the same module — into a sibling file within the same feature folder. Do not move shared logic to `apps/web/src/shared/` unless it truly belongs there; verify boundary with `sergeant-monorepo-boundaries` first.

Do not decompose files solely to pass the lint gate. Decompose when the extraction creates a coherent, independently named unit.

### 4. TypeScript strictness (Hard Rule #19 — `lint-enforced-convention`)

Hard Rule #19 requires `noUncheckedIndexedAccess: true` across the monorepo (permanent since initiative 0012 closed). When working in a file, fix unguarded index access:

```typescript
// Incorrect — may throw at runtime if items is empty
const first = items[0].name;

// Correct — handles undefined safely
const first = items[0]?.name ?? "default";
```

## Lint caching and the `pnpm lint` chain

Moved from `AGENTS.md` § Verification before PR on 2026-12-15.

- Lint is cached on two levels ([ADR-0093](../../../docs/governance/adr/0093-eslint-kept-lint-pipeline-cached.md)): Turbo caches the `lint` task per workspace, ESLint caches per file in `.eslintcache` (gitignored, shipped through the task `outputs`). Root `eslint.*.js`, `.prettierrc.json`, `.prettierignore` and `eslint-plugin-sergeant-design/index.js` are listed in `globalDependencies` in `turbo.json`. Before they were, a rule change did not invalidate the cache and `turbo run lint` reported `17 cached` green on a tree that `--force` failed. **Adding a root linter config file: add it to `globalDependencies`, otherwise you bring back a false green.**
- The resolved config is pinned by the snapshot gate `pnpm lint:eslint-config-diff` (a CI step in the `check` job, not in the `pnpm lint` chain). A rule change flips the fixtures under `scripts/__fixtures__/eslint-print-config/`: that is expected, update with `--update` and show the diff in the PR.
- The `pnpm lint` chain calls scripts directly (`node scripts/…`), not via `pnpm lint:…`: the wrapper cost ~760 ms per call, 22 s over 29 calls. Named scripts stay for standalone runs. **Adding a check to the chain: use `node …`, not `pnpm …`.**

## Prioritization

| Type | Priority | Signal |
|---|---|---|
| `blocker-invariant` Hard Rule violations (#1, #2, #3, #4, #6, #7, #20, #21 — 8 rules; #5 is `lint-enforced-convention`, not a blocker) | Highest | Data loss or outage risk |
| `lint-enforced-convention` violations | High | Tracked; clear fix path |
| Module size violations in high-churn files | Medium | Files touched > 2× per sprint per `git log` |
| `@deprecated` symbols past `@removeBy` date | Medium | Clean up during related feature work |
| Low-churn files over 600 lines | Low | Decompose only when already editing the file |

## Separate PRs for separate classes of debt

Do not mix dead-code deletion, lint-rule cleanup, and module decomposition in one PR. These are different risk profiles and different reviewers need to reason about them independently. Keep them as separate PRs.

## What NOT to do

- Do not refactor a file just because it is large — touch it when already changing behavior there.
- Do not downgrade or disable rules in `eslint.baseline.js` to silence findings — fix the underlying code.
- Do not delete Knip findings without verifying lifecycle markers (Hard Rule #10).
- Do not move logic to `packages/shared/` without a `sergeant-monorepo-boundaries` check.
- Do not create a single "cleanup PR" that mixes all three debt classes.

## Прямі entropy checks

Загальний weekly-wrapper retired за ADR-0081. Запускай джерела сигналу напряму:

| Сигнал | Локальна перевірка |
| --- | --- |
| Dead files / exports / dependencies | `pnpm dead-code:files` і `pnpm knip` |
| Docs drift / broken links | `pnpm docs:check-links` і freshness checks |
| Dependency cycles | `pnpm lint` (`import/no-cycle`) |
| Dual-write residue | `pnpm check:dualwrite-residue` |

Перед видаленням застосуй lifecycle-marker table вище. False positive виправляй у канонічному config конкретного інструмента, не в окремій wrapper-allowlist.

## Playbooks

- `docs/start/instructions/cleanup-dead-code.md` — step-by-step dead code removal with lifecycle marker guards.
- Skill catalog: `docs/start/agents/agent-skills-catalog.md`.
- [dependency-sweeper.md](../../../docs/start/instructions/dependency-sweeper.md): пакетне оновлення залежностей.
- [prettier-pass-on-docs.md](../../../docs/start/instructions/prettier-pass-on-docs.md): масовий Prettier по доках.
- [deep-module-audit.md](../../../docs/start/instructions/deep-module-audit.md): глибокий аудит модуля.

