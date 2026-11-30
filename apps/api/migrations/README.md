D1 migrations for the `DB` binding, applied in order by `wrangler d1 migrations apply DB --local` (or `--remote --env
staging` / `--env production`). Create one with `npx wrangler d1 migrations create DB <name> --cwd apps/api`. The
tests apply them to a fresh local database (test/setup.ts). Never edit a migration that has been applied remotely:
add a new one.
