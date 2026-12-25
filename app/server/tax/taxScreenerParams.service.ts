/**
 * VITA-owned tax-screener parameter contract.
 *
 * Only tax-domain inputs belong here. Benefit eligibility thresholds and
 * benefit valuations remain authoritative in jawn_iee and are deliberately
 * not represented in this contract.
 */

export const TAX_SCREENER_PARAMS_CONTRACT_VERSION =
  'jawn.vita.tax-screener-params.v1' as const;

export interface TaxParameterEvidence {
  authorityRevision: string;
  authorityDigest: string;
  sourceLocator: string;
  sourceRevision: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface PublishedParameter<T> {
  value: T;
  evidence: TaxParameterEvidence;
}

export interface EitcRate {
  rate: number;
  maxCredit: number;
}

export interface TaxScreenerAuthoritySnapshot {
  contractVersion: typeof TAX_SCREENER_PARAMS_CONTRACT_VERSION;
  taxYear: number;
  fplBySize: Record<number, PublishedParameter<number>>;
  fplAdditionalPerson: PublishedParameter<number>;
  eitcRates: Record<number, PublishedParameter<EitcRate>>;
  eitcIncomeLimit: PublishedParameter<number>;
  jurisdictionEitcPctByState: Record<string, PublishedParameter<number>>;
}

export interface TaxScreenerParamsRequest {
  taxYear: number;
  jurisdictionCode?: string;
  asOf?: Date;
}

export interface TaxScreenerParams {
  contractVersion: typeof TAX_SCREENER_PARAMS_CONTRACT_VERSION;
  taxYear: number;
  asOf: string;
  fplBySize: Record<number, number>;
  fplAdditionalPerson: number;
  eitcRates: Record<number, EitcRate>;
  eitcIncomeLimit: number;
  jurisdictionEitcPct: number | null;
  unavailable: string[];
  evidence: {
    fplBySize: Record<number, TaxParameterEvidence>;
    fplAdditionalPerson: TaxParameterEvidence;
    eitcRates: Record<number, TaxParameterEvidence>;
    eitcIncomeLimit: TaxParameterEvidence;
    jurisdictionEitcPct: TaxParameterEvidence | null;
  };
}

export class TaxScreenerAuthorityUnavailableError extends Error {
  readonly code = 'TAX_SCREENER_AUTHORITY_UNAVAILABLE';

  constructor(message: string) {
    super(message);
    this.name = 'TaxScreenerAuthorityUnavailableError';
  }
}

function unavailable(message: string): never {
  throw new TaxScreenerAuthorityUnavailableError(message);
}

function validDate(value: string, field: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) {
    unavailable(`Tax-screener authority has an invalid ${field}.`);
  }
  return date;
}

function assertEvidence(
  parameter: PublishedParameter<unknown> | undefined,
  asOf: Date,
  field: string,
): TaxParameterEvidence {
  const evidence = parameter?.evidence;
  if (
    !evidence ||
    !evidence.authorityRevision ||
    !evidence.authorityDigest ||
    !evidence.sourceLocator ||
    !evidence.sourceRevision
  ) {
    unavailable(`Tax-screener authority evidence is incomplete for ${field}.`);
  }
  const from = validDate(evidence.effectiveFrom, `${field}.effectiveFrom`);
  const to = evidence.effectiveTo
    ? validDate(evidence.effectiveTo, `${field}.effectiveTo`)
    : null;
  if (to && to < from) {
    unavailable(`Tax-screener authority effective window is invalid for ${field}.`);
  }
  if (asOf < from || (to !== null && asOf > to)) {
    unavailable(`Tax-screener authority is not effective for ${field} at ${asOf.toISOString()}.`);
  }
  return evidence;
}

function numberValue(
  parameter: PublishedParameter<number> | undefined,
  asOf: Date,
  field: string,
): number {
  assertEvidence(parameter, asOf, field);
  if (!parameter || !Number.isFinite(parameter.value) || parameter.value < 0) {
    unavailable(`Tax-screener authority has an invalid numeric value for ${field}.`);
  }
  return parameter.value;
}

function normalizedState(value: string | undefined): string {
  const state = (value ?? 'US').trim().toUpperCase();
  if (state === 'US') return state;
  if (!/^[A-Z]{2}$/.test(state)) {
    unavailable(`Invalid tax-screener jurisdiction code: ${value ?? ''}.`);
  }
  return state;
}

export function getTaxScreenerParams(
  request: TaxScreenerParamsRequest,
  authority: TaxScreenerAuthoritySnapshot | null | undefined,
): TaxScreenerParams {
  if (!authority) unavailable('No VITA tax-screener authority snapshot is available.');
  if (authority.contractVersion !== TAX_SCREENER_PARAMS_CONTRACT_VERSION) {
    unavailable(`Unsupported tax-screener authority contract: ${authority.contractVersion}.`);
  }
  if (!Number.isInteger(request.taxYear) || request.taxYear !== authority.taxYear) {
    unavailable('Tax-screener request tax year does not match the authority snapshot.');
  }
  const asOf = request.asOf ?? new Date();
  if (Number.isNaN(asOf.valueOf())) unavailable('Tax-screener request has an invalid as-of date.');
  const state = normalizedState(request.jurisdictionCode);

  const fplEntries = Object.entries(authority.fplBySize).sort(
    ([a], [b]) => Number(a) - Number(b),
  );
  if (fplEntries.length < 1) unavailable('VITA FPL authority is unavailable.');
  const fplBySize: Record<number, number> = {};
  const fplEvidence: Record<number, TaxParameterEvidence> = {};
  for (const [sizeText, parameter] of fplEntries) {
    const size = Number(sizeText);
    if (!Number.isInteger(size) || size < 1) unavailable('VITA FPL authority has an invalid household size.');
    fplBySize[size] = numberValue(parameter, asOf, `fplBySize.${size}`);
    fplEvidence[size] = assertEvidence(parameter, asOf, `fplBySize.${size}`);
  }

  const eitcEntries = Object.entries(authority.eitcRates).sort(
    ([a], [b]) => Number(a) - Number(b),
  );
  if (eitcEntries.length < 1) unavailable('VITA EITC authority is unavailable.');
  const eitcRates: Record<number, EitcRate> = {};
  const eitcEvidence: Record<number, TaxParameterEvidence> = {};
  for (const [childrenText, parameter] of eitcEntries) {
    const children = Number(childrenText);
    if (!Number.isInteger(children) || children < 0) unavailable('VITA EITC authority has an invalid child-count key.');
    if (
      !parameter ||
      !Number.isFinite(parameter.value.rate) ||
      parameter.value.rate < 0 ||
      !Number.isFinite(parameter.value.maxCredit) ||
      parameter.value.maxCredit < 0
    ) {
      unavailable(`VITA EITC authority has an invalid value for child count ${children}.`);
    }
    eitcRates[children] = { ...parameter.value };
    eitcEvidence[children] = assertEvidence(parameter, asOf, `eitcRates.${children}`);
  }

  const stateParameter = state === 'US' ? undefined : authority.jurisdictionEitcPctByState[state];
  const jurisdictionEitcPct = state === 'US'
    ? null
    : stateParameter
      ? numberValue(stateParameter, asOf, `jurisdictionEitcPct.${state}`)
      : unavailable(`No VITA state EITC authority is available for ${state}.`);

  return {
    contractVersion: TAX_SCREENER_PARAMS_CONTRACT_VERSION,
    taxYear: authority.taxYear,
    asOf: asOf.toISOString(),
    fplBySize,
    fplAdditionalPerson: numberValue(authority.fplAdditionalPerson, asOf, 'fplAdditionalPerson'),
    eitcRates,
    eitcIncomeLimit: numberValue(authority.eitcIncomeLimit, asOf, 'eitcIncomeLimit'),
    jurisdictionEitcPct,
    unavailable: [],
    evidence: {
      fplBySize: fplEvidence,
      fplAdditionalPerson: assertEvidence(authority.fplAdditionalPerson, asOf, 'fplAdditionalPerson'),
      eitcRates: eitcEvidence,
      eitcIncomeLimit: assertEvidence(authority.eitcIncomeLimit, asOf, 'eitcIncomeLimit'),
      jurisdictionEitcPct: stateParameter
        ? assertEvidence(stateParameter, asOf, `jurisdictionEitcPct.${state}`)
        : null,
    },
  };
}

export function resolveFpl(params: TaxScreenerParams, householdSize: number): number {
  if (!Number.isInteger(householdSize) || householdSize < 1) {
    throw new TaxScreenerAuthorityUnavailableError('Household size must be a positive integer.');
  }
  const direct = params.fplBySize[householdSize];
  if (direct !== undefined) return direct;
  const sizes = Object.keys(params.fplBySize).map(Number).filter(Number.isInteger);
  const max = Math.max(...sizes);
  if (!Number.isFinite(max) || max < 1 || params.fplAdditionalPerson <= 0) {
    throw new TaxScreenerAuthorityUnavailableError('FPL authority cannot resolve this household size.');
  }
  return params.fplBySize[max] + (householdSize - max) * params.fplAdditionalPerson;
}