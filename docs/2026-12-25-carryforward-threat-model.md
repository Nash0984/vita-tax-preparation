# Returning-client carryforward: threat model (2026-12-25)

Migration `0009_ssn_blind_index.sql`. Code in `app/server/vita/carryforward/`.

## What is stored

- `vita_ssn_blind_index`: one row per intake session. Holds `key_id`, a 64-character hex HMAC-SHA-256 of the 9 SSN digits, the tax year, the tenant and `retain_until`.
- `vita_carryforward_lookups`: one row per lookup. Holds the person who looked, the tax year, the matched session (if any) and `retain_until`. No SSN and no index value.

The SSN is never stored, logged or returned. It lives in memory for one request. The request logger masks SSN-shaped text and keys named `ssn`.

## How the key works

A master key per key id lives in the key service (`VITA_SSN_INDEX_KEY*`, README). The key for one site is `HKDF-SHA-256(master, salt = tenant id)`. The same SSN gives a different index at each site. Each row names its key id, so keys rotate: new rows use the new key, lookups try every accepted key, and old rows leave at season end.

## What each theft gives an attacker

| Attacker holds | Gets |
| --- | --- |
| The database only | Which sessions at one site share an SSN (equal index values), row counts, dates. No SSN. Guessing needs the key. |
| The master key only | Nothing. No index values. |
| The database and the master key | Every SSN in the index. There are about 10^9 possible SSNs, so an attacker derives each site key and tries them all offline in minutes. The index adds nothing against this attacker. |
| One derived site key | Same as above for that site only. |
| A staff login (preparer, site coordinator, admin) | The match or no-match answer for guessed SSNs at that site, limited to 20 lookups per person per hour. At that rate one account tests 480 guesses a day against 10^9 possibilities. Each lookup is audited and stored. |
| A taxpayer or reviewer login | Nothing. Those roles are refused. |

The index is for equality lookup under a rate limit. It does not protect SSNs from an attacker who gets both the database and the key. Keep the key out of the database host, backups and logs, and restrict who can read it.

## Controls

- Roles: `vita_preparer`, `vita_site_coordinator`, `admin`. Any other role, a missing user or a missing tenant is denied.
- One site and one year: a lookup for tax year N searches this site's rows for year N-1. Another site's rows are invisible (row-level security with `app.tenant_id`, tested on PostgreSQL).
- Rate limit: 20 lookups per person per hour, counted from stored rows so it holds across restarts and servers. Matches and no matches count alike. Over the limit the route answers 429.
- Two steps: a lookup answers match or no match with a session reference. Prior-year data is served by a second route and only to the person who matched that session in the last 30 minutes.
- Audit: each index write, lookup (outcome only) and prior-year read is audited. Audit details never hold an SSN or an index value.
- Retention: both tables carry `retain_until`, default December 31 of the year after creation. `purgeExpiredCarryforward` deletes expired rows per site. Stage 7 replaces the default with each site's season end and schedules the purge. Rows also go when their intake session is deleted (`ON DELETE CASCADE`).
- Constraints: the index must be 64 hex characters, one index per session, a key id is required.

## Limits

- A match is only possible within one filing season, because return data is deleted at season end. It helps when a client files two tax years in one season.
- Two people with one SSN (a data entry error) look like a match. Staff confirm identity before using prior data.
- Rotation does not re-index old rows. A row written under a dropped key stops matching. Keep a key in `VITA_SSN_INDEX_PREVIOUS_KEYS` until the season purge.
- The routes have no user interface yet. A staff panel is a follow-up.
- Not checked: key service provisioning in a real deployment, and a review of backup handling of the two tables.

## Standards

NIST SP 800-57 (key management), NIST SP 800-108 (key derivation), IRS Pub 1075 (safeguards for federal tax information), NIST SP 800-53 AC-7 and AU-2 (limits on guessing, audit events). Compliance with any of them has not been assessed.
