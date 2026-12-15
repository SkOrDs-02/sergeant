# Навчальний відкат

> **Last touched:** 2026-12-15 by @claude. **Next review:** 2027-01-09.
> **Status:** Draft

Тимчасовий файл для живої перевірки відкату ([`rollback.yml`](../../../.github/workflows/rollback.yml), [`REVIEW.md` § 11](../../../REVIEW.md#11-відкат)). PR, що його додає, змерджить `auto-merge.yml`, потім на PR ставиться мітка `revert`, і revert-PR має прибрати цей файл з `main` сам. Якщо файл досі тут, відкат не спрацював.
