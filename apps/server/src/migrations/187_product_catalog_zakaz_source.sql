-- 187: джерело 'zakaz' у product_catalog.
--
-- Точковий запит картки zakaz.ua за штрихкодом, якого немає ні в каталозі,
-- ні в OFF (`modules/nutrition/zakazLookup.ts`, рішення власника 2026-12-14).
-- Знайдене лягає сюди write-through, щоб той самий код удруге zakaz.ua не
-- питали. Шапка 123 вимагає, щоб нове джерело додавалось окремою міграцією,
-- яка змінює CHECK: це вона.
--
-- Рядки тримаються окремим джерелом свідомо: zakaz.ua не дав дозволу на
-- використання своїх даних, і якщо власник вирішить джерело прибрати,
-- це один `DELETE FROM product_catalog WHERE source = 'zakaz'`.
--
-- Адитивна зміна: старий код рядків 'zakaz' не пише, а читач без цього
-- джерела в пріоритетах ставить його в кінець (`UNKNOWN_SOURCE_RANK`).
ALTER TABLE product_catalog
  DROP CONSTRAINT IF EXISTS product_catalog_source_check;

ALTER TABLE product_catalog
  ADD CONSTRAINT product_catalog_source_check
  CHECK (source IN ('off', 'usda', 'upcitemdb', 'zakaz'));
