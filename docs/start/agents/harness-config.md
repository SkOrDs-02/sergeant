# Конфіг харнесів поза репо

> **Last touched:** 2026-12-15 by @claude (винесено з `AGENTS.md` § «Harness config lives outside the repo» без змін змісту, спека agents-md-slim). **Next review:** 2027-03-15.
> **Status:** Active

Що з конфігу харнесів живе в чекауті, а що в глобальній теці кожного інструмента. Політика репо лишається в [`AGENTS.md`](../../../AGENTS.md).

Harnesses keep their config outside the checkout, with four deliberate exceptions: the harness-neutral version registry `.agents/harness-versions.json` ([`AGENTS.md` § Harness version](../../../AGENTS.md#harness-version)), the repo-owned Codex layer `.codex/` (`config.toml`, `hooks.json`, `agents/*.toml`; 31 tracked files; `agents/*.toml` генеруються з `.claude/agents/*.md` через `pnpm codex:sync-agents`, дрейф ловить `pnpm lint:codex-agents`; стан через `pnpm codex:status`, опис у [`docs/start/agents/codex-capabilities.md`](./codex-capabilities.md)), the shared MCP wiring in `.mcp.json`, and the repo-owned Claude Code layer `.claude/` (`agents/*.md`, `settings.json` з `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` для squad-скілів, `commands/*.md`, `workflows/*.js`, `skills/*/SKILL.md`: `premortem`, `spec` і процедурні `sergeant-worktree-start`, `sergeant-worktree-cleanup`, `sergeant-commit-gate`, `sergeant-pr-ship`, `sergeant-ci-watch`, `sergeant-deploy-verify`, `memanto-capture`). Nothing else. Every harness is an **equal peer**: it reads `AGENTS.md` + `.agents/skills/` from the repo for shared policy, then keeps its own models, permissions, MCP wiring, custom agents and commands in its own global config home. **None of them is "the" driver of this repo.**

| Harness     | Config home (global, outside the repo)                                                                                  | Tool-specific wrapper                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Claude Code | `~/.claude/` (+ репо-owned `.claude/agents/*.md`: канонічні визначення ролей для ОБОХ харнесів, і `.claude/worktrees/`) | [`CLAUDE.md`](../../../CLAUDE.md)                                    |
| Codex       | репо-owned `.codex/` (`config.toml`, `hooks.json`, `agents/*.toml`): єдиний харнес, чий конфіг живе в чекауті           | [`docs/start/agents/codex-capabilities.md`](./codex-capabilities.md) |

Harness-specific primitives (session recall, worktree/branch managers, MCP tool names, dev-server runners) live in that harness's **own wrapper**, never in `AGENTS.md`. **If you are reading `AGENTS.md` and see a tool you don't have, it is not yours; use your own harness's equivalent.**

> **SECURITY.** A harness that wires a `github` (or any) MCP with a Personal Access Token keeps that token in its **own** global config, outside git. Treat such tokens as secrets: never echo, commit, or log them. Hard Rule #20 also forbids OpenClaw PATs in production.

[Окремі сесії Sergeant у Windows](./windows-sessions.md) — встановлення, відновлення та ізоляція портів і PostgreSQL на D:.
