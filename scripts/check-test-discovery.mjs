#!/usr/bin/env node
/**
 * Test-discovery guard.
 *
 * A test file that no runner picks up passes silently forever. This script lists
 * every test file in the repository and fails when one is not run by the test
 * scripts, unless it is named in scripts/test-discovery-allowlist.json with a
 * reason. It also fails when an allowlist entry is stale.
 *
 * How a file counts as run:
 * - A package's test script calls vitest. The files vitest lists count
 *   (`vitest list --filesOnly`, same config and filters as the run).
 * - A test script names the file, or a file it names imports it (node:test).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_FILE = /\.(test|spec)\.(ts|tsx|mjs|cjs|js)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'coverage', 'playwright-report', 'test-results']);
const NAMED_TEST_FILE = /[\w./-]+\.(test|spec)\.(ts|tsx|mjs|cjs|js)\b/g;
// A relative import of a test file: `import './x.test'` or `from "./x.test.ts"`.
const RELATIVE_TEST_IMPORT = /(?:import|from)\s*['"](\.{1,2}\/[^'"]+\.(?:test|spec)(?:\.[a-z]+)?)['"]/g;

export function findTestFiles(root) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIPPED_DIRS.has(name)) continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (TEST_FILE.test(name)) found.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return found.sort();
}

export function findPackages(root) {
  const dirs = ['.'];
  for (const parent of ['app', 'lib']) {
    const base = path.join(root, parent);
    if (!existsSync(base)) continue;
    if (existsSync(path.join(base, 'package.json'))) dirs.push(parent);
    else readdirSync(base).forEach((n) => existsSync(path.join(base, n, 'package.json')) && dirs.push(`${parent}/${n}`));
  }
  return dirs;
}

/** Test scripts of one package: any script named test or test:*. */
export function testScripts(packageJson) {
  return Object.entries(packageJson.scripts ?? {})
    .filter(([name]) => name === 'test' || name.startsWith('test:'))
    .map(([, command]) => command);
}

/** Files named in a script, plus the test files those files import (node:test). */
export function namedTestFiles(script, packageDir, root) {
  const seen = new Set();
  const visit = (relativeToRoot) => {
    if (seen.has(relativeToRoot)) return;
    seen.add(relativeToRoot);
    const full = path.join(root, relativeToRoot);
    if (!existsSync(full)) return;
    const source = readFileSync(full, 'utf8');
    for (const match of source.matchAll(RELATIVE_TEST_IMPORT)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(relativeToRoot), match[1]));
      const candidates = TEST_FILE.test(target) ? [target] : ['.ts', '.tsx', '.mjs', '.js'].map((e) => target + e);
      candidates.filter((c) => existsSync(path.join(root, c))).forEach(visit);
    }
  };
  for (const match of script.matchAll(NAMED_TEST_FILE)) {
    visit(path.posix.normalize(path.posix.join(packageDir === '.' ? '' : packageDir, match[0])));
  }
  return [...seen];
}

/** Arguments after `vitest run` in a script, up to the next shell operator. */
export function vitestArguments(script) {
  const match = script.match(/vitest\s+run((?:\s+[^\s&|;]+)*)/);
  return match ? match[1].trim().split(/\s+/).filter(Boolean) : null;
}

function vitestFiles(packageDir, root, args) {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'list', '--filesOnly', ...args], {
    cwd: path.join(root, packageDir),
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`vitest list failed in ${packageDir}: ${result.stderr || result.stdout}`);
  }
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => TEST_FILE.test(line))
    .map((line) => path.posix.normalize(path.posix.join(packageDir === '.' ? '' : packageDir, line)));
}

export function discoveredFiles(root) {
  const discovered = new Set();
  for (const dir of findPackages(root)) {
    const packageJson = JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8'));
    for (const script of testScripts(packageJson)) {
      namedTestFiles(script, dir, root).forEach((f) => discovered.add(f));
      const args = vitestArguments(script);
      if (args) vitestFiles(dir, root, args).forEach((f) => discovered.add(f));
    }
  }
  return discovered;
}

export function check(root, allowlist) {
  const all = findTestFiles(root);
  const discovered = discoveredFiles(root);
  const allowed = new Map(allowlist.map((entry) => [entry.file, entry.reason]));
  const problems = [];
  for (const file of all) {
    if (!discovered.has(file) && !allowed.has(file)) problems.push(`Not run by any test script: ${file}`);
  }
  for (const [file, reason] of allowed) {
    if (!all.includes(file)) problems.push(`Allowlist entry for a file that does not exist: ${file}`);
    else if (discovered.has(file)) problems.push(`Allowlist entry for a file a test script already runs: ${file}`);
    if (typeof reason !== 'string' || reason.trim() === '') problems.push(`Allowlist entry has no reason: ${file}`);
  }
  return { problems, total: all.length, discovered: all.filter((f) => discovered.has(f)).length, allowlisted: allowed.size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const allowlist = JSON.parse(readFileSync(path.join(root, 'scripts/test-discovery-allowlist.json'), 'utf8'));
  const { problems, total, discovered, allowlisted } = check(root, allowlist);
  console.log(`${total} test files: ${discovered} run by a test script, ${allowlisted} allowlisted.`);
  if (problems.length > 0) {
    problems.forEach((p) => console.error(p));
    process.exit(1);
  }
}
