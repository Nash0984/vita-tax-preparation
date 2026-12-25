import { describe, expect, it } from 'vitest';
import {
  PERSONAL_DETAILS_MESSAGE,
  containsPersonalDetails,
  findPersonalDetails,
} from '../../shared/privacy';

describe('containsPersonalDetails', () => {
  it.each([
    ['dashed number', 'Client SSN is 123-45-6789'],
    ['spaced number', 'Spaced ITIN 900 12 3456'],
    ['dotted number', 'Dotted number 900.12.3456'],
    ['nine digits', 'Unseparated number 900123456'],
    ['EIN', 'Employer EIN 12-3456789'],
    ['email', 'Email me at volunteer@example.org'],
    ['uppercase email', 'VOLUNTEER@EXAMPLE.ORG'],
    ['phone with parentheses', 'Call (555) 123-4567 for follow-up'],
    ['phone with country code', 'Call +1-555-123-4567'],
    ['phone with dots', 'Call 555.123.4567'],
    ['number at the end of a sentence', 'My number is 900-70-1234.'],
    ['number inside brackets', '[900701234]'],
  ])('refuses %s', (_label, text) => {
    expect(containsPersonalDetails(text)).toBe(true);
  });

  it.each([
    ['tax year, dollars, forms and pubs', 'For Tax Year 2026, what is the $5,300 limit in Pub 4012 page C-5 and Form 1040?'],
    ['revenue procedure and code section', 'Rev. Proc. 2025-32 and IRC 152(d) rules'],
    ['name and street address', 'Jane Doe, 123 Main Street, Springfield'],
    ['ten digits', 'order 1234567890'],
    ['eight digits', 'code 12345678'],
    ['a short dashed range', 'pages 12-34'],
    ['an empty string', ''],
    ['the word at', 'meet at the site at noon'],
  ])('allows %s', (_label, text) => {
    expect(containsPersonalDetails(text)).toBe(false);
  });
});

describe('findPersonalDetails', () => {
  it('names the kind of detail found', () => {
    expect(findPersonalDetails('900-70-1234')).toEqual(['taxpayer_id']);
    expect(findPersonalDetails('12-3456789')).toEqual(['ein']);
    expect(findPersonalDetails('a@b.org')).toEqual(['email']);
    expect(findPersonalDetails('555-123-4567')).toEqual(['phone']);
  });

  it('lists every kind in one text, once each', () => {
    expect(findPersonalDetails('900-70-1234 900-70-1235 a@b.org 555-123-4567').sort()).toEqual(['email', 'phone', 'taxpayer_id']);
  });

  it('returns nothing for clean text', () => {
    expect(findPersonalDetails('Who qualifies for the earned income credit?')).toEqual([]);
  });
});

describe('PERSONAL_DETAILS_MESSAGE', () => {
  it('names the rule and holds no digits or addresses', () => {
    expect(PERSONAL_DETAILS_MESSAGE).toMatch(/Social Security/);
    expect(PERSONAL_DETAILS_MESSAGE).not.toMatch(/\d/);
    expect(PERSONAL_DETAILS_MESSAGE).not.toContain('@');
  });
});
