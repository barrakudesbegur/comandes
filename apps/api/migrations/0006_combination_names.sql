-- A combination's name (e.g. «Gintònic»), the label of the menu's suggestion chip; NULL: the label is made from its
-- picks' names. `sort_order`: the order they're listed in, which is the default suggestions' order (they used to be
-- listed by id).
ALTER TABLE combinations ADD COLUMN name TEXT;
ALTER TABLE combinations ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
