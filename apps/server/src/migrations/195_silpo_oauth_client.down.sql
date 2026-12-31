-- Відкат 195: сервер знову бере `client_id` лише з SILPO_OAUTH_CLIENT_ID.
-- Підключення, видані заміненим клієнтом, доведеться звʼязати заново.

DROP TABLE IF EXISTS silpo_oauth_client;
