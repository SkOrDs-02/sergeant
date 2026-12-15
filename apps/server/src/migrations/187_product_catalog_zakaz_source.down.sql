-- Відкат 187: повертає CHECK без 'zakaz'.
--
-- Локальний відкат: прод ніколи не виконує down.sql (Hard Rule #4). Рядки
-- 'zakaz' видаляються першими, інакше новий CHECK не стане на таблицю.
DELETE FROM product_catalog WHERE source = 'zakaz';

ALTER TABLE product_catalog
  DROP CONSTRAINT IF EXISTS product_catalog_source_check;

ALTER TABLE product_catalog
  ADD CONSTRAINT product_catalog_source_check
  CHECK (source IN ('off', 'usda', 'upcitemdb'));
