# Database

Migrations in `migrations/` are applied in order to the Supabase project `scotland-run-sunday-game`.

Local test (needs PostgreSQL 16+):

```bash
createdb t
for f in tests/local_auth_stub.sql migrations/*.sql; do psql -v ON_ERROR_STOP=1 -d t -f $f; done
psql -d t -f tests/rls_test.sql   # every line should say PASS
```

`local_auth_stub.sql` imitates Supabase's `auth` schema and roles so RLS can be tested offline.
