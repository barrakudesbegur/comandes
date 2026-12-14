-- Bizum from comandes' own page (docs/plan-bizum-rtp.md): a Redsys try can be Bizum's.
-- `bizum`: NULL for a try on Redsys's page with every method (card and Bizum); `page` for one that opens Redsys's page
-- straight on Bizum (`DS_MERCHANT_PAYMETHODS` `z`), with the customer's mobile filled in; `request` for a request to
-- pay sent to the customer's bank app, whose page posts only when Bizum asks for its own confirmation (`BIZ00233`),
-- with `bizum_id_oper` (`Ds_Bizum_IdOper`) and the same order number.
-- `bizum_phone` is the mobile for a `page` try, sealed (src/auth/sealed.ts), and cleared when the page opens or the try
-- expires (the index finds those).
ALTER TABLE redsys_refs ADD COLUMN bizum TEXT CHECK (bizum IN ('page', 'request'));
ALTER TABLE redsys_refs ADD COLUMN bizum_phone TEXT;
ALTER TABLE redsys_refs ADD COLUMN bizum_id_oper TEXT;
CREATE INDEX redsys_refs_bizum_phone ON redsys_refs (expires_at) WHERE bizum_phone IS NOT NULL;
