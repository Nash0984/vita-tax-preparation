const HHS_CONTIGUOUS_US_JURISDICTIONS = new Set([
  'AL',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
  'NYC',
]);

/** Returns the geographic table identifier used by HHS poverty guidelines. */
export function getFederalPovertyGuidelineScope(
  jurisdictionCode: string,
): 'US' | 'AK' | 'HI' | null {
  const code = jurisdictionCode.trim().toUpperCase();
  if (code === 'US' || HHS_CONTIGUOUS_US_JURISDICTIONS.has(code)) return 'US';
  if (code === 'AK' || code.startsWith('AK-')) return 'AK';
  if (code === 'HI') return 'HI';
  return null;
}

/** Resolves the source geography for USDA federal SNAP tables. */
export function getFederalSnapPolicyScope(jurisdictionCode: string): string {
  const code = jurisdictionCode.trim().toUpperCase();
  return HHS_CONTIGUOUS_US_JURISDICTIONS.has(code) ? 'US' : code;
}
