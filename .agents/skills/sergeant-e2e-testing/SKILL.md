---
name: sergeant-e2e-testing
description: "Use when writing, reviewing, or debugging Playwright E2E tests in apps/web; for auth fixtures, network mocking, trace debugging, or CI retry config; UA: Playwright, E2E тести, e2e, smoke test."
lang: en
lang-reason: Agent-runtime SKILL — body kept EN to maximize tool-calling stability across LLM providers (Anthropic, OpenAI, etc.) whose attention bias toward English persists in tool-routing decisions even when prompts are bilingual. The bilingual trigger phrase lives in `description:` so UA-only chat routing still resolves the right SKILL.
---

# E2E Testing (Playwright) у Sergeant

Playwright uses Vite preview. Match the target to `apps/web/playwright*.config.ts` and the relevant directory under `apps/web/tests/`. For screenshots use `playwright.shots.config.ts` against a running preview. Enumerate the configs before relying on an old checklist.

## Parallel worktrees

- Read the local `.sergeant-session.json` when present. Check the worktree path, branch and assigned ports. Never paste database credentials into a report.
- For managed previews, `apps/web/playwrightSession.ts` selects `PW_PORT`, the session preview port or 4173. Keep `--strictPort` and `reuseExistingServer: false`. When occupied, choose a free port. Never kill an unknown listener.
- For a manually started preview, check a build marker from this checkout, then set both `PW_SKIP_WEBSERVER=1` and `PW_BASE_URL` to that server for lanes supporting these overrides. The PWA regression lane owns its server. Do not point a smoke run at shared data.
- Example: two simultaneous previews must show their own different markers. A third launch on a busy port must fail. Run `node --test scripts/__tests__/playwright-session.test.mjs` from the root to reproduce.

## 8 Golden Rules

1. **Web-first assertions** — use `await expect(locator).toBeVisible()` not `await page.waitForSelector()`. Web-first assertions auto-retry; raw selectors block immediately.
2. **No `waitForTimeout`** — replace any `page.waitForTimeout(N)` with a web-first assertion on the element that must appear. Timing-based waits are always wrong.
3. **Role-based selectors first** — prefer `page.getByRole("button", { name: "..." })` over CSS or `nth-child`. Fallback to `data-testid` (`getByTestId`) only when ARIA role is insufficient.
4. **State seeding via `seedFTUX`** — use `apps/web/tests/utils/seedFTUX.ts` (`"cold"`, `"pre-ftux"`, `"post-ftux"`, `"module-first-run"`) to seed `localStorage` state before navigation. Never drive the full UI sign-up/onboarding flow to reach steady state.
5. **Trace retention** — active config uses `trace: "retain-on-failure"`. Do not change to `"on"` (bloats CI artifacts). For local debugging run with `--trace on`.
6. **Screenshot on failure only** — `screenshot: "only-on-failure"` in config. Do not commit golden screenshots for non-visual-qa tests; `tests/a11y/ds-visual-qa.spec.ts` is the only allowed visual baseline.
7. **Workers = 1** — config sets `workers: 1` because tests share a single preview server. Do not change to `fullyParallel: true` without making each spec spin up its own server.
8. **Tag critical tests** — prefix test descriptions with `@critical` for auth and onboarding happy-path tests. CI can filter with `--grep @critical` for fast smoke runs.

## Reference files

For deeper guidance on specific scenarios:

- [`references/selectors.md`](references/selectors.md) — selector hierarchy, when to use `data-testid`, common anti-patterns.
- [`references/network-mocking.md`](references/network-mocking.md) — when to mock vs. use real API; MSW integration patterns.
- [`references/auth-flow.md`](references/auth-flow.md) — Sergeant-specific auth fixture using `seedFTUX` and Better Auth cookie patterns.
- [`references/traces-and-debugging.md`](references/traces-and-debugging.md) — trace flags, `--ui` mode, Playwright Inspector, CI artifact retrieval.

## Running tests

Both configs boot their own web server — do not start `pnpm build && pnpm preview` manually.

```bash
pnpm --filter @sergeant/web e2e            # smoke lane (playwright.smoke.config.ts, --grep @critical)
pnpm --filter @sergeant/web e2e:auth       # auth lane (playwright.smoke.config.ts, --grep @auth)
pnpm --filter @sergeant/web e2e:mobile     # 44px touch-target audit (playwright.mobile.config.ts, local-only)
pnpm --filter @sergeant/web e2e:profiles   # profiles lane (playwright.profiles.config.ts)
pnpm --filter @sergeant/web test:a11y      # accessibility suite (playwright.config.ts, base config)
pnpm --filter @sergeant/web test:visual    # visual regression (playwright.visual.config.ts, Argos)
pnpm --filter @sergeant/web e2e:ledger      # ledger lane (playwright.ledger.config.ts)
pnpm --filter @sergeant/web e2e:seed-rich   # rich seed for manual/verification runs
pnpm --filter @sergeant/web exec playwright test --config playwright.pwa-regression.config.ts   # PWA regression lane (no dedicated script)
pnpm --filter @sergeant/web exec playwright test --ui        # interactive UI mode (local debug)
pnpm --filter @sergeant/web exec playwright test --trace on  # force-enable traces locally
```

## What NOT to do

- Do not use `page.waitForTimeout()` — ever.
- Do not seed auth state by driving the login UI in `beforeEach` — use `seedFTUX`.
- Do not use CSS class or nth-child selectors — they break on design-system refactors.
- Do not commit snapshot updates without visual review.
- Do not change `workers` or `fullyParallel` without understanding the shared-server constraint.
- Do not run tests against the dev server (`vite dev`) — tests must run against `vite preview` to match CI.

## Playbooks

- `docs/start/instructions/write-e2e-test.md` — execution order for writing or debugging an E2E/a11y test (seedFTUX, web-first assertions, preview run, trace debug).
- `docs/start/instructions/stabilize-flaky-test.md` — when a test becomes flaky in CI.
- Skill catalog: `docs/start/agents/agent-skills-catalog.md`.
