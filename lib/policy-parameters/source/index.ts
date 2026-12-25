export {normalizePolicyIdentifier} from './policyParameterIdentity';
/** Public policy-parameter API. Domain implementations live in focused modules. */
export {
  getFederalPovertyGuidelineScope,
  getFederalSnapPolicyScope,
} from './federalGuidelineScope';
export {
  versionedPolicyParameterSchema,
  versionedPolicyParameterDocumentSchema,
  ManualReviewRequiredError,
  resolvePolicyParameter,
  describePolicyParameterSource,
} from './parameterModel';
export type {
  VersionedPolicyParameter,
  PolicyParameterValue,
  PolicyParameterLookup,
  PolicyParameterSourceDescription,
} from './parameterModel';
export {
  getSupportedFederalIncomeTaxYears,
  getIncomeTaxPolicyValue,
  getIncomeTaxPolicyValueAsOfDate,
  getIncomeTaxPolicyRecordAsOfDate,
  resolveFederalPolicyParameter,
  resolveNewYorkSnapPolicyParameter,
  resolveFederalPolicyValue,
  getFederalPolicyParameterCatalog,
  getFederalPolicyValue,
} from './parameterAuthority';
export {
  getFederalIncomeTaxBrackets,
  getFederalIncomeTaxStandardDeduction,
  getFederalIncomeTaxFilingRequirements,
  getFederalAmtParameters,
} from './federalIncomeTax';
export type {
  FederalIncomeTaxFilingRequirementThresholds,
  FederalIncomeTaxFilingRequirements,
  IncomeTaxBracketParameter,
  FederalAmtParameters,
} from './federalIncomeTax';
export {
  getFederalChildTaxCreditParameters,
  getFederalRefundableCtcEarnedIncomeParameters,
  getFederalEitcParameters,
  getFederalEducationCreditPhaseoutParameters,
  getFederalEitcInvestmentIncomeLimit,
} from './federalTaxCredits';
export type {
  FederalChildTaxCreditParameters,
  FederalRefundableCtcEarnedIncomeParameters,
  FederalEitcParameters,
} from './federalTaxCredits';
export {
  getMarylandEitcParameters,
  getCaliforniaEitcIncomeLimitExclusiveCents,
  getStateIncomeTaxBrackets,
} from './stateIncomeTax';
export {
  getFederalPovertyLevel,
  getFederalPovertyGuideline,
} from './federalPoverty';
export {
  getNewYorkSnapGrossIncomeLimitPercent,
  getFederalSnapMaximumAllotment,
  getFederalSnapStandardDeduction,
  getFederalSnapIncomeLimitPercent,
  getFederalSnapMonthlyIncomeLimits,
  getFederalSnapScalarAmount,
  getFederalSnapResourceLimit,
} from './snapParameters';
export {
  getFederalSsiBenefitRate,
  getFederalSsiResourceLimit,
  getFederalSsiIncomeExclusion,
  getFederalSsiStudentEarnedIncomeExclusion,
} from './ssiParameters';
export {
  getFederalSummerEbtBenefit,
  getFederalSummerEbtIncomeLimitPercent,
  getFederalSummerEbtBenefitMonths,
} from './summerEbtParameters';
