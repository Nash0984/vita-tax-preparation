#!/usr/bin/env node
/**
 * Audit exceptions must expire.
 *
 * pnpm-workspace.yaml lists accepted advisories under auditConfig.ignoreGhsas.
 * scripts/audit-exceptions.json gives each one a reason and an expiry date.
 * This script fails when an ignored advisory has no entry, an entry is not
 * ignored, an entry has no reason, an entry is expired, or an expiry is more
 * than 45 days away. An exception cannot outlive its date without a person
 * renewing it in a reviewed change.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_DAYS_AHEAD = 45;
const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const GHSA = /^GHSA(-[2-9cfghjmpqrvwx]{4}){3}$/;

/** Advisory ids under auditConfig.ignoreGhsas in a pnpm-workspace.yaml text. */
export function ignoredGhsas(yamlText) {
  const lines = yamlText.split('\n');
  const start = lines.findIndex((line) => /^\s+ignoreGhsas:\s*$/.test(line));
  if (start < 0) return [];
  const ids = [];
  for (const line of lines.slice(start + 1)) {
    const item = line.match(/^\s+-\s+(\S+)\s*(#.*)?$/);
    if (!item) break;
    ids.push(item[1]);
  }
  return ids;
}

export function evaluate(ignored, entries, today) {
  const problems = [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const id of ignored) {
    if (!GHSA.test(id)) problems.push(`Not an advisory id: ${id}`);
    if (!byId.has(id)) problems.push(`${id} is ignored but has no entry in scripts/audit-exceptions.json`);
  }
  for (const entry of entries) {
    if (!ignored.includes(entry.id)) problems.push(`${entry.id} has an entry but is not ignored in pnpm-workspace.yaml`);
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') problems.push(`${entry.id} has no reason`);
    if (!ISO_DATE.test(String(entry.expires)) || Number.isNaN(Date.parse(entry.expires))) {
      problems.push(`${entry.id} has no valid expiry date (YYYY-MM-DD)`);
      continue;
    }
    const daysLeft = Math.floor((Date.parse(entry.expires) - Date.parse(today)) / DAY_MS);
    if (daysLeft < 0) problems.push(`${entry.id} expired on ${entry.expires}. Fix the advisory or renew the entry with a written reason.`);
    else if (daysLeft > MAX_DAYS_AHEAD) problems.push(`${entry.id} expires in ${daysLeft} days. The longest allowed is ${MAX_DAYS_AHEAD}.`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const ignored = ignoredGhsas(readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8'));
  const entries = JSON.parse(readFileSync(path.join(root, 'scripts/audit-exceptions.json'), 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  const problems = evaluate(ignored, entries, today);
  console.log(`${ignored.length} ignored advisory(ies) checked on ${today}.`);
  if (problems.length > 0) {
    problems.forEach((p) => console.error(p));
    process.exit(1);
  }
}
