import { randomInt } from 'node:crypto';

/** Publication 4164 and MeF SubmissionIdType: originator EFIN + CCYYDDD + lowercase suffix. */
export const MEF_SUBMISSION_ID = /^(\d{6})(\d{4})(\d{3})[a-z0-9]{7}$/;
export const MEF_SUBMISSION_ID_HEADER = 'X-MeF-Submission-ID';

export function isMefSubmissionId(value: string): boolean {
  const match = MEF_SUBMISSION_ID.exec(value);
  if (!match) return false;
  const year = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return year > 0 && day >= 1 && day <= (leapYear ? 366 : 365);
}

export function createMefSubmissionId(efin: string, date: Date): string {
  if (!/^\d{6}$/.test(efin)) throw new Error('MeF requires a six-digit EFIN');
  const year = date.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const day = Math.floor((date.getTime() - jan1) / 86_400_000) + 1;
  const sequence = randomInt(36 ** 7).toString(36).padStart(7, '0');
  return `${efin}${year}${String(day).padStart(3, '0')}${sequence}`;
}
