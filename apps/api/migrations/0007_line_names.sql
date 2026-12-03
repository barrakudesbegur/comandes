-- Line names (ADR 0011): what one of a pick is called on orders, in singular and plural, as JSON {"one","other"};
-- NULL: none (a product is then called by its name). On products, variants, options and combinations.
ALTER TABLE products ADD COLUMN line_name TEXT;
ALTER TABLE variants ADD COLUMN line_name TEXT;
ALTER TABLE options ADD COLUMN line_name TEXT;
ALTER TABLE combinations ADD COLUMN line_name TEXT;

-- A combination's name (0006) becomes its line name, with no plural of its own until a manager or the seed writes
-- one. The `name` column stays, unused, so a Worker rolled back to before line names still reads it; saving a product
-- keeps writing the singular there.
UPDATE combinations
SET line_name = json_object('one', name, 'other', name)
WHERE name IS NOT NULL AND trim(name) <> '';
