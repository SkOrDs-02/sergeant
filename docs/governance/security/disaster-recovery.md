# Disaster Recovery

> **Last touched:** 2026-12-13 by @claude (бекапи Postgres і Coolify копіюються в Cloudflare R2; щотижнева перевірка відновлює саме R2-бекап). **Next review:** 2027-03-13.
> **Status:** Active

Disaster recovery defines how Sergeant recovers from catastrophic runtime or data loss events. This document keeps the expectations lightweight but explicit for a Founder+1 operating model.

## What counts as a disaster

- production database loss, corruption, or unrecoverable migration mistake
- deploy target outage where rollback is unavailable
- auth/session secrets compromise requiring coordinated key rotation
- accidental destructive change to critical automation or integration state
- backup chain cannot be restored when needed

## Recovery targets

| Surface                                                                                                                                  | Target RPO   | Target RTO | Notes                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL system of record                                                                                                              | <= 24h       | <= 4h      | Recovery depends on Coolify/VPS backup availability and restore rehearsal freshness                                                                                                                                                                                                          |
| Web / API runtime                                                                                                                        | <= 1 deploy  | <= 1h      | Prefer redeploy or rollback before infrastructure rebuild                                                                                                                                                                                                                                    |
| Mobile distribution lanes                                                                                                                | <= 1 release | <= 24h     | Store propagation can dominate recovery time                                                                                                                                                                                                                                                 |
| Background jobs / scheduled automation (BullMQ, Postgres outbox, timers — [ADR-0089](../adr/0089-job-substrates-outbox-broker-timer.md)) | <= 24h       | <= 4h      | Run inside the API container on Coolify; Redis/Postgres state must remain reconstructable. _Historical row "Console / automation surfaces" (OpenClaw console, n8n) retired with [ADR-0075](../adr/0075-openclaw-gateway-decommissioned.md) / [ADR-0090](../adr/0090-n8n-decommissioned.md)._ |

## Minimum controls

- At least one validated restore path for PostgreSQL.
- One documented rollback path for each runtime in [service-catalog.md](../../engineering/architecture/service-catalog.md).
- Secret rotation procedure ready for auth and provider keys.
- Backup restore drill performed on a regular cadence, not only after incidents.

> **2026-09-30:** the weekly automated restore verification (`.github/workflows/db-backup-verify.yml`, Sunday 04:00 UTC) is scheduled on GitHub Actions again ([ADR-0102](../adr/0102-github-actions-ci-and-autodeploy.md)); it did not run 2026-09-23..29. Whether its secrets are configured on `SkOrDs-02/sergeant` is not verified yet, so until its first green run the manual drill in [test-backup-restore.md](../../start/instructions/test-backup-restore.md) stays the freshness signal.

> **2026-12-13:** до цієї дати бекапи Postgres лежали лише на тому ж VPS (Coolify «Local only»), а щотижнева перевірка мовчки йшла без дампу (секрету не було, а база приватна). Тепер нічний бекап `sergeant-db` (03:30 UTC) і бекап самого Coolify (00:00 UTC) копіюються в Cloudflare R2 (бакет `sergeant-backups`), а `db-backup-verify.yml` відновлює найсвіжіший R2-бекап у pg18 і падає, якщо він старший за 36 год. Бекап Coolify шифрований його `APP_KEY` (`/data/coolify/source/.env` на сервері); без цього ключа він не відновлюється, тож ключ зберігається в менеджері паролів власника.

## Recovery ownership

- Database restore path: `sergeant-data-and-migrations`
- Runtime rollback and verification: `sergeant-deploy-and-observability`
- Secret rotation: follow [rotate-secrets.md](../../start/instructions/rotate-secrets.md)
- Post-incident learning: [write-postmortem.md](../../start/instructions/write-postmortem.md)

## Canonical playbooks

- [restore-from-backup.md](../../start/instructions/restore-from-backup.md)
- [test-backup-restore.md](../../start/instructions/test-backup-restore.md)
- [hotfix-prod-regression.md](../../start/instructions/hotfix-prod-regression.md)

## Recovery scenarios

| Scenario                            | First action                                                                                              | Canonical runbook                                                                                                                                      | Target                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| PostgreSQL data loss or corruption  | Stop write-heavy deploys, preserve current snapshot, restore latest verified backup into a fresh database | [`database-backup-restore.md`](../../start/instructions/database-backup-restore.md)                                                                    | RPO <= 24h, RTO <= 4h            |
| Bad migration on production         | Do not run `down.sql`; ship a compensating migration or restore into a fresh DB if data is corrupt        | [`database-backup-restore.md`](../../start/instructions/database-backup-restore.md) + AGENTS.md hard rule #4                                           | RTO depends on data impact       |
| Coolify API/runtime outage          | Roll back to the previous image or redeploy `apps/server` before rebuilding infra; verify `/health`       | [`operations-runbook.md`](../../start/instructions/operations-runbook.md)                                                                              | RTO <= 1h                        |
| Vercel web deploy/header regression | Promote previous green deployment or revert the header PR; verify COOP/COEP/CSP headers                   | [`../deploy/vercel.md`](../../operations/deploy/vercel.md)                                                                                             | RTO <= 1h                        |
| Secret compromise                   | Rotate the provider key, redeploy affected surfaces, and record the incident/exception trail              | [`rotate-secrets.md`](../../start/instructions/rotate-secrets.md), [`encryption-key-rotation.md`](../../start/instructions/encryption-key-rotation.md) | RTO <= 4h for auth/provider keys |

## Drill cadence

- PostgreSQL restore drill: every 6 months, using [`test-backup-restore.md`](../../start/instructions/test-backup-restore.md).
- Operations table-top: every quarter, start from [`operations-runbook.md`](../../start/instructions/operations-runbook.md) and walk the five runtime scenarios above.
- After each drill, update this document only if the target, owner, or canonical runbook changed.

## Operational runbooks

- [database-backup-restore.md](../../start/instructions/database-backup-restore.md) — Coolify/Postgres `pg_dump`/`pg_restore` commands, smoke-test SQL, migration-skew handling.
- [encryption-key-rotation.md](../../start/instructions/encryption-key-rotation.md) — Better Auth + Mono token-encryption rotation.
