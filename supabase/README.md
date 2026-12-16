# Database

Migrations in `migrations/` are applied in order, first to the Supabase project `members game dev` (test site), then,
after release approval, to `members game prod`.

Local test (needs PostgreSQL 16+):

```bash
createdb t
for f in tests/local_auth_stub.sql migrations/*.sql; do psql -v ON_ERROR_STOP=1 -d t -f $f; done
psql -d t -f tests/rls_test.sql   # every line should say PASS
```

`local_auth_stub.sql` imitates Supabase's `auth` schema and roles so RLS can be tested offline.

Every test file runs against the same database, one after another:

```bash
for t in tests/*_test.sql; do [ $t = tests/demo_test.sql ] || psql -d t -f $t; done   # each stops at its first FAIL
```

The demo test runs in its own fresh database (the demo club is a second club, and the other tests expect Scotland Run
alone). Its setup script acts as the platform owner, which a fresh local database doesn't have, so add a local one
first (never run `local_platform_owner.sql` against a real project):

```bash
createdb d
for f in tests/local_auth_stub.sql migrations/*.sql; do psql -v ON_ERROR_STOP=1 -d d -f $f; done
psql -d d -f tests/local_platform_owner.sql
psql -d d -f demo/demo_setup.sql
psql -d d -f tests/demo_test.sql
```
