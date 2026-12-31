/**
 * Deterministic tax-to-benefits cross-enrollment screening.
 *
 * Uses @workspace/policy-parameters for federal programs (SNAP, Summer EBT, SSI)
 * and documented statutory constants for PA Property Tax/Rent Rebate (PTRR,
 * 53 P.S. § 6926.1301, Act 7 of 2023) because PA PTRR is not exported by
 * @workspace/policy-parameters yet.
 *
 * No FTI is persisted here and no external call is made. Final eligibility is
 * always decided by the administering agency.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  getFederalPovertyLevel,
  getFederalSnapIncomeLimitPercent,
  getFederalSnapMaximumAllotment,
  getFederalSsiBenefitRate,
  getFederalSsiIncomeExclusion,
  getFederalSummerEbtBenefit,
  getFederalSummerEbtIncomeLimitPercent,
} from '@workspace/policy-parameters';
import {
  consentRecords,
  federalTaxReturns,
  signatureRecords,
  type VitaIntakeSession,
} from '@shared/schema';
import { db } from '../../platform/db';
import { BENEFITS_CROSS_ENROLLMENT_FORM_VERSION } from '../../filing/consentSignature.service';

export type BenefitProgramId = 'snap' | 'summer_ebt' | 'ssi' | 'pa_ptrr';

export interface BenefitProgramScreening {
  program: BenefitProgramId;
  label: string;
  likelyEligible: boolean;
  estimatedBenefitDollars: number | null;
  period: 'monthly' | 'annual' | 'summer';
  thresholdDollars: number;
  citation: string;
  reason: string;
}

export interface BenefitsScreeningResult {
  intakeSessionId: string;
  taxYear: number;
  asOfDate: string;
  stateCode: string;
  householdSize: number;
  annualIncomeDollars: number;
  programs: BenefitProgramScreening[];
  consent: {
    granted: boolean;
    requiredFormVersion: string;
    canGrantBeforeSignature: boolean;
    returnId: string | null;
  };
  disclaimer: string;
}

export interface PureBenefitsScreeningInput {
  intakeSessionId: string;
  taxYear: number;
  stateCode: string;
  householdSize: number;
  childrenCount: number;
  isJoint: boolean;
  annualIncomeDollars: number;
  earnedIncomeDollars: number;
  socialSecurityDollars: number;
  hasSenior65Plus: boolean;
  hasDisability?: boolean;
  consent?: BenefitsScreeningResult['consent'];
}

// PA Property Tax/Rent Rebate (PTRR), 53 P.S. § 6926.1301 (Act 7 of 2023).
const PA_PTRR_INCOME_LIMIT_DOLLARS = 45_000;
const PA_PTRR_TIERS: ReadonlyArray<{ maxIncome: number; rebateDollars: number }> = [
  { maxIncome: 8_000, rebateDollars: 1_000 },
  { maxIncome: 15_000, rebateDollars: 770 },
  { maxIncome: 18_000, rebateDollars: 500 },
  { maxIncome: PA_PTRR_INCOME_LIMIT_DOLLARS, rebateDollars: 380 },
];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNonNegativeNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function fplScope(stateCode: string): 'US' | 'AK' | 'HI' {
  const upper = stateCode.toUpperCase();
  if (upper === 'AK') return 'AK';
  if (upper === 'HI') return 'HI';
  return 'US';
}

function paPtrrRebateForIncome(eligibleIncomeDollars: number): number {
  for (const tier of PA_PTRR_TIERS) {
    if (eligibleIncomeDollars <= tier.maxIncome) {
      return tier.rebateDollars;
    }
  }
  return 0;
}

/** Pure screening helper so unit tests can exercise all rules without a DB. */
export function evaluateHouseholdBenefits(
  input: PureBenefitsScreeningInput,
): BenefitsScreeningResult {
  const policyYear = Math.min(Math.max(Math.trunc(input.taxYear), 2024), 2026);
  const asOfDate = `${policyYear}-06-01`;
  const stateCode = input.stateCode.trim().toUpperCase() || 'US';
  const scope = fplScope(stateCode);
  const householdSize = Math.max(1, Math.min(50, Math.trunc(input.householdSize)));
  const childrenCount = Math.max(0, Math.trunc(input.childrenCount));
  const annualIncomeDollars = Math.max(0, Math.round(input.annualIncomeDollars));
  const earnedIncomeDollars = Math.max(0, Math.round(input.earnedIncomeDollars));
  const socialSecurityDollars = Math.max(0, Math.round(input.socialSecurityDollars));
  const monthlyGrossDollars = Math.round(annualIncomeDollars / 12);

  const annualFpl = getFederalPovertyLevel(householdSize, scope, asOfDate);
  const snapGrossPercent = getFederalSnapIncomeLimitPercent('gross', 'US', asOfDate);
  const snapGrossMonthlyLimit = Math.ceil((annualFpl * snapGrossPercent) / 1200);
  const snapMaxMonthly = getFederalSnapMaximumAllotment(householdSize, scope, asOfDate);
  const snapEligible = monthlyGrossDollars <= snapGrossMonthlyLimit;

  const sebtAsOfDate = `${Math.max(policyYear, 2025)}-06-01`;
  const sebtScope = scope === 'AK' ? 'AK-URBAN' : scope;
  const sebtPercent = getFederalSummerEbtIncomeLimitPercent(sebtAsOfDate);
  const sebtAnnualLimit = Math.ceil((annualFpl * sebtPercent) / 100);
  const sebtPerChild = getFederalSummerEbtBenefit(sebtScope, sebtAsOfDate);
  const sebtEligible = childrenCount > 0 && annualIncomeDollars <= sebtAnnualLimit;

  const ssiFbrMonthly = getFederalSsiBenefitRate(input.isJoint, asOfDate);
  const ssiGeneralExcl = getFederalSsiIncomeExclusion('general', asOfDate);
  const ssiEarnedExcl = getFederalSsiIncomeExclusion('earned', asOfDate);
  const monthlyEarned = Math.round(earnedIncomeDollars / 12);
  const monthlyUnearned = Math.max(0, monthlyGrossDollars - monthlyEarned);
  const countableUnearned = Math.max(0, monthlyUnearned - ssiGeneralExcl);
  const unusedGeneral = Math.max(0, ssiGeneralExcl - monthlyUnearned);
  const countableEarned =
    Math.max(0, monthlyEarned - unusedGeneral - ssiEarnedExcl) * 0.5;
  const ssiCountableMonthly = Math.round(countableUnearned + countableEarned);
  const ssiAgeOrDisability = input.hasSenior65Plus || Boolean(input.hasDisability);
  const ssiBenefitEstimate = Math.max(0, ssiFbrMonthly - ssiCountableMonthly);
  const ssiEligible = ssiAgeOrDisability && ssiCountableMonthly < ssiFbrMonthly;

  const programs: BenefitProgramScreening[] = [
    {
      program: 'snap',
      label: 'SNAP food benefits',
      likelyEligible: snapEligible,
      estimatedBenefitDollars: snapEligible ? snapMaxMonthly : null,
      period: 'monthly',
      thresholdDollars: snapGrossMonthlyLimit,
      citation: '7 U.S.C. § 2014(c) (130% FPL gross monthly screen)',
      reason: snapEligible
        ? `Estimated monthly income ($${monthlyGrossDollars}) is at or below the $${snapGrossMonthlyLimit} gross limit. Estimate shows the maximum allotment.`
        : `Estimated monthly income ($${monthlyGrossDollars}) is above the $${snapGrossMonthlyLimit} gross limit.`,
    },
    {
      program: 'summer_ebt',
      label: 'Summer EBT (SUN Bucks)',
      likelyEligible: sebtEligible,
      estimatedBenefitDollars: sebtEligible ? sebtPerChild * childrenCount : null,
      period: 'summer',
      thresholdDollars: sebtAnnualLimit,
      citation: '42 U.S.C. § 1762 (185% FPL school-age child screen)',
      reason:
        childrenCount === 0
          ? 'No dependent children were listed on this intake.'
          : sebtEligible
            ? `Annual income ($${annualIncomeDollars}) is at or below the $${sebtAnnualLimit} limit for ${childrenCount} child(ren).`
            : `Annual income ($${annualIncomeDollars}) is above the $${sebtAnnualLimit} limit.`,
    },
    {
      program: 'ssi',
      label: 'Supplemental Security Income (SSI)',
      likelyEligible: ssiEligible,
      estimatedBenefitDollars: ssiEligible ? ssiBenefitEstimate : null,
      period: 'monthly',
      thresholdDollars: ssiFbrMonthly,
      citation: '42 U.S.C. § 1382 (federal benefit rate; resource limits also apply)',
      reason: !ssiAgeOrDisability
        ? 'Requires age 65 or older, blindness, or a qualifying disability.'
        : ssiEligible
          ? `Countable monthly income ($${ssiCountableMonthly}) is below the $${ssiFbrMonthly} federal benefit rate. Resource limits still apply.`
          : `Countable monthly income ($${ssiCountableMonthly}) meets or exceeds the $${ssiFbrMonthly} federal benefit rate.`,
    },
  ];

  if (stateCode === 'PA') {
    const ptrrIncome = Math.max(
      0,
      Math.round(annualIncomeDollars - socialSecurityDollars * 0.5),
    );
    const ptrrAgeOrDisability = input.hasSenior65Plus || Boolean(input.hasDisability);
    const ptrrRebate = paPtrrRebateForIncome(ptrrIncome);
    const ptrrEligible = ptrrAgeOrDisability && ptrrIncome <= PA_PTRR_INCOME_LIMIT_DOLLARS;
    programs.push({
      program: 'pa_ptrr',
      label: 'PA Property Tax/Rent Rebate',
      likelyEligible: ptrrEligible,
      estimatedBenefitDollars: ptrrEligible ? ptrrRebate : null,
      period: 'annual',
      thresholdDollars: PA_PTRR_INCOME_LIMIT_DOLLARS,
      citation: '53 P.S. § 6926.1301 (Act 7 of 2023)',
      reason: !ptrrAgeOrDisability
        ? 'Requires age 65 or older, surviving spouse age 50+, or disability.'
        : ptrrEligible
          ? `PA eligible income ($${ptrrIncome}, counting 50% of Social Security) is within the $${PA_PTRR_INCOME_LIMIT_DOLLARS} limit.`
          : `PA eligible income ($${ptrrIncome}) is above the $${PA_PTRR_INCOME_LIMIT_DOLLARS} limit.`,
    });
  }

  return {
    intakeSessionId: input.intakeSessionId,
    taxYear: input.taxYear,
    asOfDate,
    stateCode,
    householdSize,
    annualIncomeDollars,
    programs,
    consent: input.consent ?? {
      granted: false,
      requiredFormVersion: BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
      canGrantBeforeSignature: false,
      returnId: null,
    },
    disclaimer:
      'This is a screening estimate only. The benefit agency makes the final decision.',
  };
}

export async function screenHouseholdBenefits(
  session: VitaIntakeSession,
): Promise<BenefitsScreeningResult> {
  const metadata = asRecord(session.metadata);
  const prefill = asRecord(metadata.prefill);
  const address = asRecord(prefill.address);
  const intakeIncome = asRecord(metadata.income);

  const [ret] = await db
    .select()
    .from(federalTaxReturns)
    .where(
      and(
        eq(federalTaxReturns.tenantId, session.tenantId),
        eq(federalTaxReturns.intakeSessionId, session.id),
      ),
    )
    .orderBy(desc(federalTaxReturns.updatedAt))
    .limit(1);

  const form1040 = asRecord(ret?.form1040Data);
  const formAddress = asRecord(form1040.address);
  const formTaxpayer = asRecord(form1040.taxpayerInfo ?? form1040.taxpayer);
  const formSpouse = asRecord(form1040.spouseInfo ?? form1040.spouse);
  const formIncome = asRecord(form1040.income);
  const formDocs = asRecord(form1040.sourceDocuments);
  const formDependents = Array.isArray(form1040.dependents) ? form1040.dependents : null;
  const prefillDependents = Array.isArray(prefill.dependents) ? prefill.dependents : [];

  const filingStatus = String(
    ret?.filingStatus ?? session.maritalStatusDec31 ?? metadata.filingStatus ?? 'single',
  );
  const isJoint = filingStatus === 'married_joint';
  const dependentCount = formDependents
    ? formDependents.length
    : prefillDependents.length > 0
      ? prefillDependents.length
      : Math.trunc(asNonNegativeNumber(metadata.dependents));

  const householdSize = 1 + (isJoint ? 1 : 0) + dependentCount;
  const stateCode = String(formAddress.state ?? address.state ?? metadata.state ?? 'US')
    .trim()
    .toUpperCase();

  const w2Obj = asRecord(formIncome.w2Income);
  const earnedFromReturnCents = asNonNegativeNumber(
    w2Obj.taxpayerWages ?? w2Obj.wages ?? (typeof formIncome.w2Income === 'number' ? formIncome.w2Income : 0),
  );
  const earnedFromIntake = asNonNegativeNumber(intakeIncome.wages);
  const earnedIncomeDollars =
    earnedFromReturnCents > 0 ? Math.round(earnedFromReturnCents / 100) : Math.round(earnedFromIntake);

  const annualFromReturnCents = ret?.adjustedGrossIncome ?? null;
  const annualFromIntake =
    asNonNegativeNumber(intakeIncome.wages) +
    asNonNegativeNumber(intakeIncome.interest) +
    asNonNegativeNumber(intakeIncome.otherIncome);
  const annualIncomeDollars =
    annualFromReturnCents !== null && annualFromReturnCents > 0
      ? Math.round(annualFromReturnCents / 100)
      : Math.round(annualFromIntake);

  const socialSecurityDollars = asNonNegativeNumber(formDocs.ssa1099);

  const taxpayerAge = asNonNegativeNumber(formTaxpayer.age ?? asRecord(prefill.taxpayer).age);
  const spouseAge = asNonNegativeNumber(formSpouse.age ?? asRecord(prefill.spouse).age);
  const hasSenior65Plus = taxpayerAge >= 65 || (isJoint && spouseAge >= 65);
  const hasDisability = Boolean(formTaxpayer.isDisabled || formSpouse.isDisabled);

  let consentGranted = false;
  let canGrantBeforeSignature = false;

  if (ret) {
    const activeConsents = await db
      .select()
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.tenantId, session.tenantId),
          eq(consentRecords.returnId, ret.id),
          eq(consentRecords.consentType, 'benefits_cross_enrollment'),
          isNull(consentRecords.revokedAt),
        ),
      );
    consentGranted = activeConsents.some(
      (c) => c.formVersion === BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
    );

    const existingSigs = await db
      .select({ id: signatureRecords.id })
      .from(signatureRecords)
      .where(
        and(
          eq(signatureRecords.tenantId, session.tenantId),
          eq(signatureRecords.returnId, ret.id),
          eq(signatureRecords.signerRole, 'taxpayer'),
        ),
      )
      .limit(1);
    const editableStatus = ret.efileStatus === 'draft' || ret.efileStatus === 'prepared';
    canGrantBeforeSignature = editableStatus && existingSigs.length === 0;
  }

  return evaluateHouseholdBenefits({
    intakeSessionId: session.id,
    taxYear: ret?.taxYear ?? session.taxYear,
    stateCode,
    householdSize,
    childrenCount: dependentCount,
    isJoint,
    annualIncomeDollars,
    earnedIncomeDollars,
    socialSecurityDollars,
    hasSenior65Plus,
    hasDisability,
    consent: {
      granted: consentGranted,
      requiredFormVersion: BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
      canGrantBeforeSignature,
      returnId: ret?.id ?? null,
    },
  });
}
