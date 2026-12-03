-- A product's own colour family (domain.md › Catalog): one of the category tones ('drink', 'beer', 'mix', 'food',
-- 'card'), or NULL to take its category's. Lets Birra keep beer's colour and Combinat mix's inside «Begudes».
ALTER TABLE products ADD COLUMN tone TEXT;
