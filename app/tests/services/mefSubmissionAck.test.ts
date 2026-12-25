import { describe, expect, it } from 'vitest';
import {
  createMefSubmissionId,
  isMefSubmissionId,
} from '../../server/filing/mefSubmissionId';
import { parseMefAcknowledgement } from '../../server/filing/mefTransmission.service';
import { mefAcknowledgement } from '../fixtures/mefAcknowledgement';

const ID = '1234562026045abc1234';

describe('MeF submission ID (EFIN + year + day of year + 7 chars)', () => {
  it('builds EFIN, year, 3-digit day of year and a 7-character suffix', () => {
    const id = createMefSubmissionId('123456', new Date('2026-02-14T10:00:00Z'));
    expect(id).toMatch(/^123456202604\d[a-z0-9]{7}$/);
    expect(id.slice(0, 13)).toBe('1234562026045');
    expect(isMefSubmissionId(id)).toBe(true);
  });

  it.each([
    ['2026-01-01T00:00:00Z', '001'],
    ['2026-12-31T23:59:59Z', '365'],
    ['2028-12-31T23:59:59Z', '366'],
  ])('day of year for %s is %s', (iso, day) => {
    expect(createMefSubmissionId('123456', new Date(iso)).slice(10, 13)).toBe(day);
  });

  it('is random per call', () => {
    const d = new Date('2026-02-14T10:00:00Z');
    expect(createMefSubmissionId('123456', d)).not.toBe(createMefSubmissionId('123456', d));
  });

  it.each(['12345', '1234567', 'abcdef', ''])('rejects EFIN %j', (efin) => {
    expect(() => createMefSubmissionId(efin, new Date())).toThrow('six-digit EFIN');
  });

  it.each([
    ['too short', '123456202604abc123'],
    ['uppercase suffix', '1234562026045ABC1234'],
    ['day 000', '1234562026000abc1234'],
    ['day 366 in a common year', '1234562026366abc1234'],
    ['day 367', '1234562028367abc1234'],
    ['year 0000', '1234560000045abc1234'],
    ['non-alphanumeric', '1234562026045abc12-4'],
  ])('isMefSubmissionId rejects %s', (_l, value) => {
    expect(isMefSubmissionId(value)).toBe(false);
  });

  it('accepts day 366 in a leap year', () => {
    expect(isMefSubmissionId('1234562028366abc1234')).toBe(true);
  });
});

describe('parseMefAcknowledgement', () => {
  it('parses an accepted acknowledgement', async () => {
    expect(await parseMefAcknowledgement(mefAcknowledgement(ID, 'Accepted'))).toEqual({
      submissionId: ID,
      status: 'accepted',
    });
  });

  it('parses a rejection with its first rule number and message', async () => {
    expect(await parseMefAcknowledgement(mefAcknowledgement(ID, 'Rejected', 'R0000-500', 'Bad SSN'))).toEqual({
      submissionId: ID,
      status: 'rejected',
      rejectCode: 'R0000-500',
      rejectReason: 'Bad SSN',
    });
  });

  it('returns the first of several validation errors', async () => {
    const xml = mefAcknowledgement(ID, 'Rejected', 'R0000-001', 'First').replace(
      '</ValidationErrorList>',
      '<ValidationErrorGrp errorId="2"><RuleNum>R0000-002</RuleNum><ErrorMessageTxt>Second</ErrorMessageTxt></ValidationErrorGrp></ValidationErrorList>',
    );
    expect((await parseMefAcknowledgement(xml))?.rejectCode).toBe('R0000-001');
  });

  it('treats an Exception status as unusable', async () => {
    expect(await parseMefAcknowledgement(mefAcknowledgement(ID, 'Exception'))).toBeNull();
  });

  it('rejects a rejection with no rule number', async () => {
    const xml = mefAcknowledgement(ID, 'Rejected').replace(/<RuleNum>[^<]*<\/RuleNum>/, '');
    expect(await parseMefAcknowledgement(xml)).toBeNull();
  });

  it.each([
    ['empty body', ''],
    ['not XML', 'Accepted'],
    ['malformed XML', '<Acknowledgement'],
    ['wrong root', '<Other xmlns="http://www.irs.gov/efile"/>'],
  ])('returns null for %s', async (_l, body) => {
    expect(await parseMefAcknowledgement(body)).toBeNull();
  });

  it('requires the IRS efile namespace', async () => {
    const xml = mefAcknowledgement(ID).replace(' xmlns="http://www.irs.gov/efile"', '');
    expect(await parseMefAcknowledgement(xml)).toBeNull();
  });

  it('requires the EFIN to match the first six characters of the submission ID', async () => {
    const xml = mefAcknowledgement(ID).replace('<EFIN>123456</EFIN>', '<EFIN>654321</EFIN>');
    expect(await parseMefAcknowledgement(xml)).toBeNull();
  });

  it('requires IRS as the government code and 1040 as the submission type', async () => {
    expect(await parseMefAcknowledgement(mefAcknowledgement(ID).replace('>IRS<', '>PA<'))).toBeNull();
    expect(await parseMefAcknowledgement(mefAcknowledgement(ID).replace('>1040<', '>4868<'))).toBeNull();
  });

  it('rejects a malformed submission ID', async () => {
    expect(await parseMefAcknowledgement(mefAcknowledgement('123456'))).toBeNull();
  });
});
