-- Members only (ADR 0019): a variant or an option customers never see or order, while members still sell it, as a
-- product's `customer_visible` already did for the whole product. 1: customers see it (every existing one).
ALTER TABLE variants ADD COLUMN customer_visible INTEGER NOT NULL DEFAULT 1 CHECK (customer_visible IN (0, 1));
ALTER TABLE options ADD COLUMN customer_visible INTEGER NOT NULL DEFAULT 1 CHECK (customer_visible IN (0, 1));
