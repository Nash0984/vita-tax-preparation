import { describe, expect, it } from 'vitest';
import { efileResultBody } from '../../server/filing/efileResponse';

const base = { success: false, federalReturnId: 'r1', efileStatus: 'ready' };

describe('efileResultBody', () => {
  it('leaves a successful result as it is', () => {
    const ok = { success: true, federalReturnId: 'r1', efileStatus: 'queued' };
    expect(efileResultBody(ok, 'req-1')).toEqual(ok);
  });

  it('adds a plain error when IRS transmission is off, and keeps the fields clients already read', () => {
    const body = efileResultBody(
      { ...base, errors: ['MeF transmission is not configured.'], classification: 'not_configured' },
      'req-1',
    );
    expect(body).toMatchObject({ success: false, classification: 'not_configured', errors: ['MeF transmission is not configured.'] });
    expect(body.error).toEqual({
      code: 'IRS_TRANSMISSION_OFF',
      message: 'IRS transmission is off in this build. The return is signed and ready. Nothing was sent.',
      requestId: 'req-1',
    });
  });

  it('uses the first problem as the message for any other refusal', () => {
    const body = efileResultBody({ ...base, errors: ['The taxpayer has not signed.', 'Review missing.'] }, 'req-2');
    expect(body.error).toEqual({ code: 'EFILE_REFUSED', message: 'The taxpayer has not signed.', requestId: 'req-2' });
  });

  it('has a generic message when the refusal lists no problem', () => {
    expect(efileResultBody(base, 'req-3').error).toMatchObject({ code: 'EFILE_REFUSED', message: 'The return could not be queued.' });
  });
});
