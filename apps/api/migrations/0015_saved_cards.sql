-- Kept cards (Redsys's pay-by-reference, docs/plan.md › 18 Dec · saved cards): a Redsys try can carry a kept card.
-- `card`: NULL for an ordinary try; `save` for a card payment on Redsys's page that asks Redsys to keep the card
-- (`DS_MERCHANT_IDENTIFIER` `REQUIRED`); otherwise a try that pays with a kept card, sealed (src/auth/sealed.ts): the
-- reference Redsys gave, which comandes' page signs into the form when the customer's bank wants its check.
ALTER TABLE redsys_refs ADD COLUMN card TEXT;
