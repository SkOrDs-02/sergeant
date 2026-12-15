-- Відкат 188: прибирає спільну базу внесків.
--
-- Локальний відкат: прод ніколи не виконує down.sql (Hard Rule #4). Внески
-- людей губляться; сканер повертається до каталогу й зовнішніх джерел.
DROP TABLE IF EXISTS product_contribution_reports;
DROP TABLE IF EXISTS product_contributions;
