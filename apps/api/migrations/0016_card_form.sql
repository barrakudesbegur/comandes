-- The card form on our own page (Redsys's inSite, ADR 0021): a payment whose bank wants its check waits on the row of
-- its try while the customer is on their bank's screen.
-- `card_check`: sealed (src/auth/sealed.ts): what comandes' page posts to the bank (`creq`), and what finishes the payment
-- after it (Redsys's id for the card typed, which only our key can use). Emptied as the bank's answer is taken.
-- `check_opened_at`: comandes' page posted it to the bank, once.
ALTER TABLE redsys_refs ADD COLUMN card_check TEXT;
ALTER TABLE redsys_refs ADD COLUMN check_opened_at TEXT;
