# PostgreSQL filing release smoke

Run from the workspace root:

```sh
pnpm --filter @workspace/jawn_vita_efile_diy exec vitest run tests/integration/filingLifecycle.postgres.test.ts
```

Requires the workspace dependencies and PostgreSQL's `initdb`, `pg_ctl` and
`psql` on PATH. The test takes all PostgreSQL executables from the directory
containing `initdb`, so their versions stay consistent.

## What it proves

- Creates a new, dedicated `jawn_vita_efile_diy` database in a temporary local
  PostgreSQL cluster; never connects to a workspace or published database.
- Runs the real `pnpm run db:migrate` installer, checks its complete ordered
  checksum ledger, and reruns it to verify an unchanged install is safe.
- Boots `server/index.ts` in `NODE_ENV=production`, including the restricted
  runtime-role, migration-readiness and tenant-RLS startup gates.
- Authenticates distinct synthetic taxpayer, preparer and certified reviewer
  accounts over HTTP. Verifies Secure, HttpOnly, SameSite cookies and session
  rows in PostgreSQL.
- Creates intake and a linked return, calculates tax, generates actual Form
  1040 XML and stages it through the existing return-edit HTTP API before signing.
  Administrative fixture setup supplies the preparer assignment and reviewer
  certification; those administrative workflows are not covered here.
- Refuses premature transmission, then persists taxpayer consent, signature,
  preparer attestation, independent quality review and the transmission attempt.
- Sends the transmission to a local HTTP outage fixture, proving the real
  transport/retry persistence without contacting an external tax authority.
- Restarts the production-mode process and reuses the same signed cookies to
  read the persisted filing and transmission status. Logout deletes the session.
- Destroys only its temporary cluster after the run.

The former `vita-efile-app`, `VITA_DATABASE_URL`, and `db:push` task references
predate the current product. Schema push is not supported: it would omit the
versioned SQL's grants, RLS policies, functions, and migration evidence. The
supported command is `db:migrate` with separate migration authority; the runtime
uses the separate `JAWN_VITA_EFILE_DIY_DB_*` connection settings and raw
`JAWN_VITA_EFILE_DIY_DB_PASSWORD` secret.

## Installation correction and existing data

The clean baseline validates the migration role's restricted attributes rather
than issuing `ALTER ROLE ... NOSUPERUSER NOBYPASSRLS` from that same restricted
role. PostgreSQL requires superuser authority even for that no-op alteration.
Cluster roles and schema-creation authority are provisioned independently before
the product installer runs. The runtime account is never elevated.

This correction changes the baseline source checksum. An already-recorded older
baseline remains different and must fail closed; **do not replace its ledger
checksum, replay the baseline, reset the database, or apply this test's fixture
setup to an existing database.** Any existing installation requires a separately
approved, non-destructive reconciliation. This smoke changes no existing database
and grants no release approval.

This is HTTP/database evidence, not a signed-in browser test, built-distribution
test, IRS schema/conformance certification, real IRS acceptance, or approval to
release. The local PostgreSQL fixture uses trust authentication on an isolated
loopback port; it does not establish hosted TLS or credential validity.
