import {describe, expect, it} from 'vitest';
import {validateInitialAdminPassword} from '../../server/identity/auth';
import {
  PASSWORD_MAXIMUM_LENGTH,
  PASSWORD_MINIMUM_LENGTH_CEILING,
  PASSWORD_MINIMUM_LENGTH_DEFAULT,
  PASSWORD_MINIMUM_LENGTH_FLOOR,
  isValidPasswordMinimumLength,
  normalizePasswordMinimumLength,
} from '../../server/identity/passwordPolicy.constants';

const DEFAULT_MINIMUM = PASSWORD_MINIMUM_LENGTH_DEFAULT;

describe('password policy constants', () => {
  it('defaults to 8, floors at 6, tops out at 64 and caps passwords at 128', () => {
    expect(PASSWORD_MINIMUM_LENGTH_DEFAULT).toBe(8);
    expect(PASSWORD_MINIMUM_LENGTH_FLOOR).toBe(6);
    expect(PASSWORD_MINIMUM_LENGTH_CEILING).toBe(64);
    expect(PASSWORD_MAXIMUM_LENGTH).toBe(128);
  });

  it('accepts only whole numbers from the floor to the ceiling', () => {
    expect(isValidPasswordMinimumLength(6)).toBe(true);
    expect(isValidPasswordMinimumLength(64)).toBe(true);
    expect(isValidPasswordMinimumLength(5)).toBe(false);
    expect(isValidPasswordMinimumLength(65)).toBe(false);
    expect(isValidPasswordMinimumLength(8.5)).toBe(false);
    expect(isValidPasswordMinimumLength('8')).toBe(false);
    expect(isValidPasswordMinimumLength(null)).toBe(false);
  });

  it('clamps a damaged stored value so it never drops below the floor', () => {
    expect(normalizePasswordMinimumLength(1)).toBe(6);
    expect(normalizePasswordMinimumLength(0)).toBe(6);
    expect(normalizePasswordMinimumLength(-10)).toBe(6);
    expect(normalizePasswordMinimumLength(500)).toBe(64);
    expect(normalizePasswordMinimumLength('12')).toBe(12);
    expect(normalizePasswordMinimumLength('not a number')).toBe(8);
    expect(normalizePasswordMinimumLength(null)).toBe(8);
    expect(normalizePasswordMinimumLength({})).toBe(8);
  });
});

describe('initial administrator password rule', () => {
  it('accepts exactly the default 8 characters and rejects 7', () => {
    expect(
      validateInitialAdminPassword('k7Rq-m2Z', 'siteadmin', DEFAULT_MINIMUM),
    ).toBeNull();
    expect(
      validateInitialAdminPassword('k7Rq-m2', 'siteadmin', DEFAULT_MINIMUM),
    ).toBe('Password must be at least 8 characters');
  });

  it('follows the owner setting at the floor of 6', () => {
    expect(validateInitialAdminPassword('k7Rq-m', 'siteadmin', 6)).toBeNull();
    expect(validateInitialAdminPassword('k7Rq-', 'siteadmin', 6)).toBe(
      'Password must be at least 6 characters',
    );
  });

  it('follows the owner setting at the ceiling of 64', () => {
    expect(
      validateInitialAdminPassword('k'.repeat(64), 'siteadmin', 64),
    ).toBeNull();
    expect(validateInitialAdminPassword('k'.repeat(63), 'siteadmin', 64)).toBe(
      'Password must be at least 64 characters',
    );
  });

  it('still rejects passwords over the maximum', () => {
    expect(
      validateInitialAdminPassword(
        'k'.repeat(129),
        'siteadmin',
        DEFAULT_MINIMUM,
      ),
    ).toBe('Password must be no more than 128 characters');
    expect(
      validateInitialAdminPassword(
        'k'.repeat(128),
        'siteadmin',
        DEFAULT_MINIMUM,
      ),
    ).toBeNull();
  });

  it('still rejects common passwords and passwords built on the username', () => {
    expect(
      validateInitialAdminPassword('Password123', 'siteadmin', DEFAULT_MINIMUM),
    ).toBe('Choose a password that is not common or based on the username');
    expect(
      validateInitialAdminPassword('administrator', 'someone', DEFAULT_MINIMUM),
    ).toBe('Choose a password that is not common or based on the username');
    expect(
      validateInitialAdminPassword(
        'xx-siteadmin-xx',
        'SiteAdmin',
        DEFAULT_MINIMUM,
      ),
    ).toBe('Choose a password that is not common or based on the username');
  });
});
