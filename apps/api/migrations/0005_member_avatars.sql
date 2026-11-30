-- A member's Google profile photo, from the `picture` claim of their last Google sign-in through Access (docs/ops/
-- infra.md › The application `comandes`). Only https URLs on Google's photo hosts are kept (src/auth/access.ts); a
-- sign-in by email code leaves it as it was. NULL: coloured initials.
ALTER TABLE members ADD COLUMN avatar_url TEXT;
