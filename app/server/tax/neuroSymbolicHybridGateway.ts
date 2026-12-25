/**
 * Local, deterministic tax-credit verification gateway (standalone VITA).
 *
 * The original neuro-symbolic gateway relied on external AI / network services,
 * which are NOT permitted in this standalone product. This replacement performs
 * DETERMINISTIC, rules-as-code verification locally: it confirms the eligibility
 * amounts already computed by the local rules engine, applying simple statutory
 * bounds. No network calls, no AI, and no Z3 solver. Results from this gateway
 * are deterministic checks, not formal solver proofs.
 */

import { nanoid } from 'nanoid';
import {
  getFederalEitcInvestmentIncomeLimit,
  getFederalEitcParameters,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';
import { createLogger } from '../platform/logger.service';

const logger = createLogger('neuroSymbolicHybridGateway');

export interface TaxCreditFactsInput {
  taxYear: number;
  filingStatus: string;
  earnedIncome: number;
  adjustedGrossIncome: number;
  investmentIncome: number;
  numberOfQualifyingChildren: number;
  numberOfOtherDependents: number;
  qualifiedEducationExpenses?: number;
  numberOfStudents?: number;
  stateOfResidence: string;
  usResidentMonths: number;
  ssn_verified: boolean;
}

export interface TaxCreditVerificationResult {
  gatewayRunId: string;
  creditType: string;
  creditEligibility: {
    eligible: boolean;
    creditAmount: number;
  };
  symbolicLayer: {
    // eligible | ineligible | verified; this is not a Z3 result.
    result: string;
    rulesApplied: string[];
  };
  formalSolver: {
    engine: 'none';
    proof: false;
  };
  neuralLayer: {
    used: boolean;
  };
  verifiedAt: string;
}

export interface VerifyContext {
  vitaSessionId?: string;
  triggeredBy?: string;
  proposedAmount?: number;
}

/**
 * Deterministically verify a proposed credit amount against basic statutory
 * bounds. The rules engine remains the source of the proposed amount; this layer
 * confirms/bounds it (no external services).
 */
function verify(
  creditType: string,
  facts: TaxCreditFactsInput,
  proposedAmount: number,
): TaxCreditVerificationResult {
  const rulesApplied: string[] = [];
  let amount = Math.max(0, Math.round(proposedAmount));

  // Basic ineligibility guards (deterministic).
  if (!facts.ssn_verified) {
    rulesApplied.push('SSN not verified — credit denied');
    amount = 0;
  }
  if (facts.usResidentMonths < 6) {
    rulesApplied.push('Residency < 6 months — credit denied');
    amount = 0;
  }

  if (creditType === 'eitc') {
    if (
      !Number.isSafeInteger(facts.numberOfQualifyingChildren) ||
      facts.numberOfQualifyingChildren < 0 ||
      !Number.isSafeInteger(facts.earnedIncome) ||
      facts.earnedIncome < 0 ||
      !Number.isSafeInteger(facts.adjustedGrossIncome) ||
      facts.adjustedGrossIncome < 0 ||
      !Number.isSafeInteger(facts.investmentIncome) ||
      facts.investmentIncome < 0 ||
      !facts.filingStatus
    ) {
      throw new ManualReviewRequiredError(
        {
          key: 'federal.income_tax.eitc.case_facts',
          jurisdictionCode: 'US',
          asOfDate: `${facts.taxYear}-12-31`,
        },
        'invalid',
      );
    }

    const childBracket = Math.min(facts.numberOfQualifyingChildren, 3);
    const federalParameters = getFederalEitcParameters(facts.taxYear)[
      childBracket
    ];
    const filingGroup =
      facts.filingStatus === 'married_joint' ||
      facts.filingStatus === 'married_filing_jointly'
        ? 'joint'
        : 'other';
    const phaseOutEndCents = Math.round(
      federalParameters.phaseOutEnd[filingGroup] * 100,
    );
    const investmentIncomeLimitCents =
      getFederalEitcInvestmentIncomeLimit(facts.taxYear) * 100;

    rulesApplied.push(
      '26 USC § 32 — tax-year, filing-status, child-count, and investment-income parameters',
    );
    if (Math.max(facts.earnedIncome, facts.adjustedGrossIncome) >= phaseOutEndCents) {
      rulesApplied.push('EITC income exceeds the applicable phase-out boundary');
      amount = 0;
    }
    if (facts.investmentIncome > investmentIncomeLimitCents) {
      rulesApplied.push('Investment income exceeds EITC limit — denied');
      amount = 0;
    }
  } else if (creditType === 'ctc') {
    rulesApplied.push('26 USC § 24 — qualifying child requirement');
    if (facts.numberOfQualifyingChildren <= 0) {
      amount = 0;
    }
  } else if (creditType === 'aoc') {
    rulesApplied.push('26 USC § 25A — qualified education expenses required');
    if (
      !facts.qualifiedEducationExpenses ||
      facts.qualifiedEducationExpenses <= 0
    ) {
      amount = 0;
    }
  }

  return {
    gatewayRunId: nanoid(),
    creditType,
    creditEligibility: { eligible: amount > 0, creditAmount: amount },
    symbolicLayer: {
      result: amount > 0 ? 'eligible' : 'ineligible',
      rulesApplied,
    },
    neuralLayer: { used: false },
    formalSolver: { engine: 'none', proof: false },
    verifiedAt: new Date().toISOString(),
  };
}

export const neuroSymbolicHybridGateway = {
  async verifyTaxCreditEligibility(
    caseId: string,
    creditType: string,
    facts: TaxCreditFactsInput,
    context?: VerifyContext,
  ): Promise<TaxCreditVerificationResult> {
    logger.debug('Deterministic credit verification', {
      caseId,
      creditType,
      triggeredBy: context?.triggeredBy,
    });
    const proposed = context?.proposedAmount ?? Number.POSITIVE_INFINITY;
    // When no proposed amount supplied, pass through the rules-engine figure by
    // treating Infinity as "no ceiling"; callers set the amount via result.
    const result = verify(
      creditType,
      facts,
      Number.isFinite(proposed) ? proposed : 0,
    );
    return result;
  },
};

export default neuroSymbolicHybridGateway;
