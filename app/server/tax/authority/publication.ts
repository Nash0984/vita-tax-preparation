/**
 * VITA tax-authority publication boundary.
 *
 * These records are source-controlled authority projections. They are not
 * runtime seeds and this module never mutates the database. A deployment
 * pipeline must publish the revision after review and record the digest and
 * effective period in the VITA authority tables.
 */
import {createHash} from 'node:crypto';
import {
  getSupportedFederalIncomeTaxYears,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';
import incomeTaxPolicyData from '@workspace/policy-parameters/income-tax-data';
import marylandIncomeTaxPolicyData from '@workspace/policy-parameters/maryland-income-tax-data';
import marylandStateTaxTableData from '@workspace/policy-parameters/maryland-state-tax-table-data';
import {VITA_RULE_CATALOG} from './catalog/vita-rule-catalog';
import {VITA_RULE_CITATIONS} from './citations/vita-rule-citations';
import {VITA_RAC_RULES} from './certification-rules';
import {STATE_TAX_CREDIT_AXIOMS} from './programs/state/state-tax-credits-index';

const taxYears = getSupportedFederalIncomeTaxYears();
export const VITA_TAX_AUTHORITY_REVISION = 'vita-tax-authority-v2';
export const VITA_TAX_AUTHORITY_EFFECTIVE_FROM = `${Math.min(...taxYears)}-01-01`;
export const VITA_TAX_AUTHORITY_EFFECTIVE_TO = `${Math.max(...taxYears)}-12-31`;

const authorityPayload = {
  revision: VITA_TAX_AUTHORITY_REVISION,
  effectiveFrom: VITA_TAX_AUTHORITY_EFFECTIVE_FROM,
  effectiveTo: VITA_TAX_AUTHORITY_EFFECTIVE_TO,
  taxYears,
  incomeTaxPolicyData,
  marylandIncomeTaxPolicyData,
  marylandStateTaxTableData,
  ruleCatalog: VITA_RULE_CATALOG,
  certificationCitations: VITA_RULE_CITATIONS,
  certificationRules: VITA_RAC_RULES,
  stateTaxCreditRules: STATE_TAX_CREDIT_AXIOMS,
  taxParameterPublication: {
    manifestId: 'jawn.vita-tax-parameters.v1',
    ownerApprovedTier: 0,
    files: ['tax_ctc.yaml', 'tax_eitc.yaml', 'tax_pa40.yaml'],
    status: 'draft_for_governed_publication',
  },
};

export const VITA_TAX_AUTHORITY_DIGEST = `sha256:${createHash('sha256')
  .update(JSON.stringify(authorityPayload))
  .digest('hex')}`;

export function assertTaxYearPublished(taxYear: number): void {
  if (!taxYears.includes(taxYear)) {
    throw new ManualReviewRequiredError(
      {
        key: `federal.income_tax.required_filing_parameter_set.${taxYear}`,
        jurisdictionCode: 'US',
        asOfDate: `${taxYear}-12-31`,
      },
      'missing',
    );
  }
}
