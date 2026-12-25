/**
 * Backward-compatibility check for migrations.
 *
 * A deploy applies migrations while the previous app version still serves
 * requests, and keeps serving them if the new version fails to start. Every
 * migration must therefore work with the previous app version. This scanner
 * flags statements that break an old version: removing or renaming things it
 * reads, tightening rules it may violate on its next write.
 *
 * A migration that needs one of these statements carries a line
 * `-- compat-ok: <reason>` (reason of 10 or more characters) and ships in a
 * release after the code stopped using the old shape.
 */

export const COMPAT_MARKER = 'compat-ok:';

/** Migrations applied before this check existed. Do not add to this set. */
export const GRANDFATHERED_MIGRATIONS: ReadonlySet<string> = new Set([
  '0000_jawn_vita_efile_diy_baseline',
  '0001_require_explicit_human_tenant',
  '0002_drop_tenant_id_defaults',
  '0003_vita_role_identifier_rename',
  '0004_taxpayer_consent_details',
  '0005_reviewed_return_hash',
  '0006_unique_federal_submission_id',
  '0007_password_minimum_length_setting',
  '0008_form8879_ceremony',
  '0009_ssn_blind_index',
  '0010_pa_tax_returns',
  '0011_reject_notice_clock',
  '0012_return_spouse_user',
  '0013_form8879_spouse',
]);

export interface CompatFinding {
  rule: string;
  line: number;
  text: string;
}

const STATEMENT_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  ['drop_table', /\bDROP\s+TABLE\b/i],
  ['drop_column', /\bDROP\s+COLUMN\b/i],
  ['drop_type', /\bDROP\s+TYPE\b/i],
  ['drop_schema', /\bDROP\s+SCHEMA\b/i],
  ['rename', /\bRENAME\b/i],
  ['alter_column_type', /\bALTER\s+COLUMN\s+\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i],
  ['set_not_null', /\bSET\s+NOT\s+NULL\b/i],
  ['add_constraint', /\bADD\s+CONSTRAINT\b/i],
  ['unique_index', /\bCREATE\s+UNIQUE\s+INDEX\b/i],
  ['truncate', /\bTRUNCATE\b/i],
];

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, match => ' '.repeat(match.length));
}

/** Split on a character at parenthesis depth 0, keeping each piece's offset. */
function splitTopLevel(text: string, separator: string): Array<{ text: string; start: number }> {
  const pieces: Array<{ text: string; start: number }> = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === separator && depth === 0) {
      pieces.push({ text: text.slice(start, index), start });
      start = index + 1;
    }
  }
  pieces.push({ text: text.slice(start), start });
  return pieces;
}

function lineOf(sql: string, offset: number): number {
  return sql.slice(0, offset).split('\n').length;
}

export function findIncompatibleStatements(sql: string): CompatFinding[] {
  const cleaned = stripComments(sql);
  const findings: CompatFinding[] = [];
  for (const statement of splitTopLevel(cleaned, ';')) {
    const trimmed = statement.text.trim();
    if (!trimmed) continue;
    const offset = statement.start + (statement.text.length - statement.text.trimStart().length);
    const line = lineOf(cleaned, offset);
    const flat = trimmed.replace(/\s+/g, ' ');
    for (const [rule, pattern] of STATEMENT_RULES) {
      if (pattern.test(flat)) findings.push({ rule, line, text: flat });
    }
    if (/^ALTER\s+TABLE\b/i.test(flat)) {
      for (const clause of splitTopLevel(trimmed, ',')) {
        const clauseText = clause.text.replace(/\s+/g, ' ');
        if (/\bADD\s+COLUMN\b/i.test(clauseText) && /\bNOT\s+NULL\b/i.test(clauseText) && !/\bDEFAULT\b/i.test(clauseText)) {
          findings.push({ rule: 'add_not_null_without_default', line, text: flat });
        }
      }
    }
  }
  return findings;
}

export function hasCompatMarker(sql: string): boolean {
  return sql.split('\n').some(line => {
    const match = /^\s*--\s*compat-ok:\s*(.*)$/i.exec(line);
    return match !== null && match[1].trim().length >= 10;
  });
}
