-- 195: заміна OAuth-клієнта Сільпо, коли там забули нашу реєстрацію.
--
-- 2026-12-31 Сільпо перестало впізнавати `client_id` із SILPO_OAUTH_CLIENT_ID:
-- «Звʼязати Сільпо» відкривало голий JSON `Invalid client_id` у всіх. Досі це
-- лікувала лише ручна ре-реєстрація і правка змінної в Coolify. Тепер сервер
-- реєструється сам (`modules/silpo/oauth.ts::ensureLiveClientId`), а новий
-- `client_id` має пережити рестарт: ним же оновлюються видані токени.
--
-- Ключ - значення з env, якому належить заміна: коли змінну оновлять вручну,
-- старий рядок перестає діяти сам. `client_id` публічний (PKCE, без секрету),
-- тож шифрування не потрібне. Даних користувачів у таблиці немає.
--
-- Additive, single-phase: одна нова таблиця, наявні дані не змінюються.

CREATE TABLE IF NOT EXISTS silpo_oauth_client (
  configured_client_id TEXT PRIMARY KEY,
  client_id            TEXT NOT NULL,
  registered_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE silpo_oauth_client IS
  'Replacement Silpo OAuth client_id obtained via Dynamic Client Registration after Silpo forgot the one in SILPO_OAUTH_CLIENT_ID. Keyed by that env value, so changing the env var retires the row. Public client (PKCE), no secret, no user data.';
