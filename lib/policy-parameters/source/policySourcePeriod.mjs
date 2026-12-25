/** Preserve declared rule periods without inventing dates from year labels. */
export function getRuleSourcePeriod(lines, lineIndex, sourceFile, previousContext) {
  if (!sourceFile.endsWith('.rules.ts')) return {};
  const following = [];
  for (let index = lineIndex + 1; index < Math.min(lines.length, lineIndex + 50); index++) {
    if (/^\s*}\s*[,;]?\s*$/.test(lines[index])) break;
    following.push(lines[index]);
  }
  const context = [previousContext, ...following].join('\n');
  const period = {};
  for (const [field, target] of [
    ['effectiveDate', 'effectiveFrom'],
    ['effectiveFrom', 'effectiveFrom'],
    ['effectiveThrough', 'effectiveThrough'],
  ]) {
    const matches = [...context.matchAll(
      new RegExp(`^\\s*${field}\\s*:\\s*(.+?)\\s*,?\\s*$`, 'gm'),
    )];
    const raw = matches.at(-1)?.[1];
    if (!raw) continue;
    const literal = /^(?:new Date\()?['"`](\d{4}-\d{2}-\d{2})['"`]\)?,?$/.exec(raw);
    if (literal) period[target] = literal[1];
    else {
      const expression = raw.replace(/,$/, '');
      period[`${target}Expression`] = expression;
      if (/^[A-Za-z_$][\w$]*$/.test(expression)) {
        const declaration = lines.join('\n').match(new RegExp(
          `\\bconst\\s+${expression}\\s*=\\s*(?:new Date\\()?['"]([0-9]{4}-[0-9]{2}-[0-9]{2})['"]`,
        ));
        if (declaration) period[target] = declaration[1];
      }
    }
  }
  return Object.keys(period).length ? {sourcePeriod: period} : {};
}
