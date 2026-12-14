---
name: spec
description: Interview the user in depth about a feature or product idea, then write a self-contained spec in docs/work/specs/ to execute in a fresh session. Invoke PROACTIVELY whenever the user requests a new feature, screen, endpoint, workflow, or behavior change that is bigger than a small fix and has no existing spec - interview first, code after.
---

# /spec - interview → spec → fresh session

The user has an idea but has not designed it. Your job is to extract the design through an interview, then produce a spec good enough that a fresh session (with zero context from this conversation) can implement it.

## Phase 1 - Interview

Interview the user with the AskUserQuestion tool. Converse in the user's language.

- Do NOT ask obvious questions or things already stated. Dig into the hard parts: edge cases, failure modes, tradeoffs, UI/UX behavior, what happens at boundaries (empty state, offline, concurrent edits, bad input).
- Ask about scope: what is explicitly OUT of scope for v1.
- Ask what success looks like and how the result can be verified end-to-end.
- Offer concrete options with tradeoffs rather than open-ended questions - the user prefers picking between 2-3 options over designing from scratch.
- Keep interviewing in rounds until the hard parts are covered. Typically 2-4 rounds. Stop when new answers stop changing the design.

## Phase 2 - Write the spec

Copy `docs/work/specs/TEMPLATE.md` to `docs/work/specs/<topic>.md` (or the path the user names) and fill it in Ukrainian. Keep the template headings: `pnpm lint:specs` gates them. The spec must be self-contained:

- **Проблема** and **Мета** - one paragraph each.
- **Рішення дизайну** - every interview answer that shapes implementation, stated as a decision, not as Q&A history.
- **Поверхня змін** - name the files, modules, and interfaces involved (verify paths exist before naming them).
- **Поза скоупом v1** - explicit list.
- **Верифікація (обовʼязково)** - an end-to-end check that proves the feature works: exact commands to run, expected output, and/or a click-through script.
- No references to "this conversation" - the reader has zero context.

For the full Sergeant rules (decision provenance, what the agent never decides), follow `.agents/skills/sergeant-spec/SKILL.md`.

## Phase 3 - Hand off

Tell the user: run `/clear` (or open a fresh session) and prompt "Implement docs/work/specs/<topic>.md". Explain in one line why: clean context executes a spec better and cheaper than this interview-laden session.
