# Clean rehearsal of render.yaml (2026-12-25)

> Update 2027-01-01: #146 removed demo mode, the demo sign-in and the practice households. This note stays as the record for `render.yaml`, which stays until the owner decides about the Render copy. The live site runs on Railway (`docs/2026-12-26-railway-demo-settings.md`).

Question: does a clean checkout of `main`, given only the settings in `render.yaml`, build, set up the database, start and answer health checks, and does the web process fit in 512 MB (Render free)?

Method: `git clone` of the repository at commit 49f9984 (PR 63 merged), a throwaway PostgreSQL 16 with a limited owner `neondb_owner` (can create roles and databases, no superuser) and an empty database `jawn_vita_efile_diy`. The environment came from parsing `render.yaml`: `value` entries as written, `generateValue` entries as `openssl rand -base64 32`, the one `sync: false` entry as the owner connection string. The build command ran as written, then the start command as written, under `env -i`.

| Check | Result |
| --- | --- |
| Install, build | passed |
| `db:provision`, `db:migrate` (14 migrations) | passed |
| Start (boot role and row-security checks) | passed |
| `GET /api/health` | `{"status":"ok"}` |
| `GET /api/health/ready` | `{"status":"ok"}` (runs `select 1`) |
| One single household in Chromium: prepare, attest, review, advice, consent, Form 8879, ERO PIN, printable PDF | passed, PDF 200, 3,013 bytes |
| Peak resident memory of the web process (`VmHWM`) | 207 MB |

Memory: 207 MB peak is 40 percent of 512 MB. It was read from the kernel's high-water mark for the process after start, migrations excluded (they ran in the build), the full single-household walk and the PDF. Not tested: many visitors at once, a joint household, a larger PDF. The test did not enforce a 512 MB cap on the process, it measured the peak.

Deviations from Render, all on this machine:
- `corepack enable` and `corepack prepare` were replaced by shims. This machine's node directory is read-only for `enable`, and corepack's own download ignores the sandbox proxy. The shims link the pnpm 10.28.0 already installed. Render's own image runs the real commands, which were not rehearsed.
- Node 22.24 here, Node 24 on Render (`NODE_VERSION`). pnpm warns about the engine and the suite passes on 22.
- The database is on port 5432 on localhost with SSL off. Neon uses `sslmode=verify-full` from the owner string, which the migrate step honors. The runtime login connects with `verify-full` to a non-local host by default.
- Items 1, 2 and 4 of the pre-public list (reset, banner, rate limits) were not in `main` at this commit, so the rehearsed server ran without them.

Not rehearsed: anything that needs Render or Neon themselves, the free plan's cold start time, and whether Render exposes service settings to the build command.
