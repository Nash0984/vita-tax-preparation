/** Focused parameterAuthority policy authority; public exports are preserved by index.ts. */
import federalBenefitParameterData from './data/federal-benefit-parameters.json';
import incomeTaxParameterData from './data/income-tax-parameters.json';
import marylandIncomeTaxParameterData from './data/maryland-income-tax-parameters.json';
import marylandStateTaxTableData from './data/maryland-state-tax-tables.json';
import newYorkSnapParameterData from './data/new-york-snap-parameters.json';
import {
  ManualReviewRequiredError,
  isoDateSchema,
  resolvePolicyParameter,
  versionedPolicyParameterDocumentSchema,
} from './parameterModel';
import type {
  PolicyParameterLookup,
  PolicyParameterValue,
  VersionedPolicyParameter,
} from './parameterModel';
import {normalizePolicyIdentifier} from './policyParameterIdentity';

export const federalPolicyDocument =
  versionedPolicyParameterDocumentSchema.parse(federalBenefitParameterData);

export const federalPolicyParameters = federalPolicyDocument.parameters;

export const newYorkSnapPolicyDocument =
  versionedPolicyParameterDocumentSchema.parse(newYorkSnapParameterData);

export const newYorkSnapPolicyParameters = newYorkSnapPolicyDocument.parameters;

export const incomeTaxPolicyDocument =
  versionedPolicyParameterDocumentSchema.parse(incomeTaxParameterData);

export const marylandIncomeTaxPolicyDocument =
  versionedPolicyParameterDocumentSchema.parse(marylandIncomeTaxParameterData);

export const marylandStateTaxTableDocument =
  versionedPolicyParameterDocumentSchema.parse(marylandStateTaxTableData);

/** Publication inventory only; calculations still validate the requested value. */
export function getSupportedFederalIncomeTaxYears(): number[] {
  const prefixes = [
    'federal.income_tax.brackets',
    'federal.income_tax.standard_deduction',
    'federal.income_tax.ctc',
    'federal.income_tax.eitc',
    'federal.income_tax.eitc_investment_income_limit',
  ];
  const records = incomeTaxPolicyDocument.parameters;
  const years = new Set(
    records.flatMap(record => {
      const match = /^federal\.income_tax\.brackets\.(\d{4})$/.exec(
        normalizePolicyIdentifier(record.key),
      );
      return match ? [Number(match[1])] : [];
    }),
  );
  return [...years]
    .filter(year =>
      prefixes.every(prefix => {
        const date = `${year}-12-31`;
        return (
          records.filter(
            record =>
              normalizePolicyIdentifier(record.key) === `${prefix}.${year}` &&
              normalizePolicyIdentifier(record.jurisdictionCode) === 'us' &&
              record.status === 'approved' &&
              record.effectiveFrom <= date &&
              (record.effectiveThrough === null ||
                record.effectiveThrough >= date),
          ).length === 1
        );
      }),
    )
    .sort((left, right) => right - left);
}

export function getIncomeTaxPolicyValue<T extends PolicyParameterValue>(
  key: string,
  jurisdictionCode: string,
  taxYear: number,
  expectedUnit: string,
): T {
  if (!Number.isSafeInteger(taxYear) || taxYear < 1900 || taxYear > 9999) {
    throw new RangeError('taxYear must be a valid four-digit year.');
  }
  return getIncomeTaxPolicyValueAsOfDate<T>(
    key,
    jurisdictionCode,
    `${taxYear}-12-31`,
    expectedUnit,
  );
}

export function getIncomeTaxPolicyValueAsOfDate<T extends PolicyParameterValue>(
  key: string,
  jurisdictionCode: string,
  asOfDate: string,
  expectedUnit: string,
): T {
  const lookup = {
    key,
    jurisdictionCode,
    asOfDate,
  };
  if (!isoDateSchema.safeParse(asOfDate).success) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  const parameter = resolvePolicyParameter(
    [
      ...incomeTaxPolicyDocument.parameters,
      ...marylandIncomeTaxPolicyDocument.parameters,
      ...marylandStateTaxTableDocument.parameters,
    ],
    lookup,
    incomeTaxPolicyDocument.jurisdictionAliases,
  );
  if (parameter.unit !== expectedUnit) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  return structuredClone(parameter.value) as T;
}

const incomeTaxPolicyRecords = (): VersionedPolicyParameter[] => [
  ...incomeTaxPolicyDocument.parameters,
  ...marylandIncomeTaxPolicyDocument.parameters,
  ...marylandStateTaxTableDocument.parameters,
];

/**
 * The approved record in force on a date, with its citation, source and dates.
 * Fails closed: no record, two records or a bad date raise ManualReviewRequiredError.
 */
export function getIncomeTaxPolicyRecordAsOfDate(
  key: string,
  jurisdictionCode: string,
  asOfDate: string,
): VersionedPolicyParameter {
  const lookup = {key, jurisdictionCode, asOfDate};
  if (!isoDateSchema.safeParse(asOfDate).success) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  return structuredClone(
    resolvePolicyParameter(
      incomeTaxPolicyRecords(),
      lookup,
      incomeTaxPolicyDocument.jurisdictionAliases,
    ),
  );
}

/** Every approved record in force on a date, newest key order, optionally for one jurisdiction. */
export function listIncomeTaxPolicyRecordsAsOfDate(
  asOfDate: string,
  jurisdictionCode?: string,
): VersionedPolicyParameter[] {
  if (!isoDateSchema.safeParse(asOfDate).success) {
    throw new ManualReviewRequiredError(
      {key: '*', jurisdictionCode: jurisdictionCode ?? '*', asOfDate},
      'invalid',
    );
  }
  const wanted = jurisdictionCode?.trim().toUpperCase();
  return incomeTaxPolicyRecords()
    .filter(
      record =>
        record.status === 'approved' &&
        record.effectiveFrom <= asOfDate &&
        (record.effectiveThrough === null || record.effectiveThrough >= asOfDate) &&
        (wanted === undefined || record.jurisdictionCode.toUpperCase() === wanted),
    )
    .sort(
      (a, b) =>
        a.jurisdictionCode.localeCompare(b.jurisdictionCode) ||
        a.key.localeCompare(b.key),
    )
    .map(record => structuredClone(record));
}

export function resolveFederalPolicyParameter(
  lookup: PolicyParameterLookup,
): VersionedPolicyParameter {
  return resolvePolicyParameter(
    federalPolicyParameters,
    lookup,
    federalPolicyDocument.jurisdictionAliases,
  );
}

export function resolveNewYorkSnapPolicyParameter(
  lookup: PolicyParameterLookup,
): VersionedPolicyParameter {
  return resolvePolicyParameter(newYorkSnapPolicyParameters, lookup);
}

export function resolveFederalPolicyValue<T extends PolicyParameterValue>(
  lookup: PolicyParameterLookup,
  expectedUnit: string,
): T {
  const parameter = resolveFederalPolicyParameter(lookup);
  if (parameter.unit !== expectedUnit) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  return structuredClone(parameter.value) as T;
}

export function getFederalPolicyParameterCatalog(): readonly VersionedPolicyParameter[] {
  return federalPolicyParameters;
}

export function getFederalPolicyValue<T extends PolicyParameterValue>(
  key: string,
  jurisdictionCode: string,
  asOfDate: string,
  expectedUnit: string,
): T {
  return resolveFederalPolicyValue<T>(
    {key, jurisdictionCode, asOfDate},
    expectedUnit,
  );
}
