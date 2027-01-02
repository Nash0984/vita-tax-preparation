import { useState } from 'react';
import { Alert, Badge, Button, Card, Checkbox, Input, Select } from './ui-lite';
import { api, errorMessage } from '../lib/api';

type FederalFormRuleKey =
  | 'cdccCreditAmount'
  | 'hsaDeductionLimit'
  | 'saversCreditAmount'
  | 'ptcNetCreditAmount'
  | 'scheduleAItemizedDeduction';

interface FederalFormCheckResult {
  available: boolean;
  ruleId: string;
  value: unknown;
  z3Status: string;
  citations?: string[];
  reason?: string;
}

const FORM_OPTIONS: Array<{ value: FederalFormRuleKey; label: string }> = [
  {
    value: 'cdccCreditAmount',
    label: 'Form 2441: Child and dependent care credit',
  },
  {
    value: 'hsaDeductionLimit',
    label: 'Form 8889: HSA deduction limit',
  },
  {
    value: 'saversCreditAmount',
    label: "Form 8880: Saver's credit",
  },
  {
    value: 'ptcNetCreditAmount',
    label: 'Form 8962: Premium tax credit',
  },
  {
    value: 'scheduleAItemizedDeduction',
    label: 'Schedule A: Itemized deductions',
  },
];

function toCents(dollarsText: string): number {
  const num = Number(dollarsText);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

function formatCents(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return (value / 100).toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
    });
  }
  return value == null ? 'No result' : String(value);
}

export default function FederalFormChecksCard({
  taxYear,
  filingStatus,
  agiCents,
  earnedIncomeCents,
}: {
  taxYear: number;
  filingStatus: string;
  agiCents: number;
  earnedIncomeCents: number;
}) {
  const [ruleKey, setRuleKey] = useState<FederalFormRuleKey>('cdccCreditAmount');

  // Form 2441
  const [qualifyingPeople, setQualifyingPeople] = useState('1');
  const [careExpenses, setCareExpenses] = useState('2500');
  const [excludedBenefits, setExcludedBenefits] = useState('0');
  const [taxpayerEarned, setTaxpayerEarned] = useState('');
  const [spouseEarned, setSpouseEarned] = useState('');

  // Form 8889
  const [familyHsa, setFamilyHsa] = useState(false);
  const [eligibleMonths, setEligibleMonths] = useState('12');
  const [lastMonthRule, setLastMonthRule] = useState(false);
  const [ageAtYearEnd, setAgeAtYearEnd] = useState('40');
  const [employerHsa, setEmployerHsa] = useState('0');
  const [taxpayerHsa, setTaxpayerHsa] = useState('2000');

  // Form 8880
  const [retirementContrib, setRetirementContrib] = useState('1500');

  // Form 8962
  const [enrollmentPremium, setEnrollmentPremium] = useState('6000');
  const [slcspPremium, setSlcspPremium] = useState('6500');
  const [requiredContrib, setRequiredContrib] = useState('2000');
  const [advancePtc, setAdvancePtc] = useState('3600');

  // Schedule A
  const [medicalExpenses, setMedicalExpenses] = useState('0');
  const [saltPaid, setSaltPaid] = useState('4000');
  const [mortgageInterest, setMortgageInterest] = useState('8000');
  const [charityPaid, setCharityPaid] = useState('1000');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FederalFormCheckResult | null>(null);

  async function onRunCheck() {
    setError(null);
    setResult(null);
    if (
      ruleKey === 'cdccCreditAmount' &&
      filingStatus === 'married_joint' &&
      (taxpayerEarned.trim() === '' || spouseEarned.trim() === '')
    ) {
      setError('Enter both taxpayer and spouse earned income to determine the lesser-spouse Form 2441 limit.');
      return;
    }
    setBusy(true);
    const onDate = `${taxYear}-12-31`;
    let facts: Record<string, boolean | number | string> = {};

    if (ruleKey === 'cdccCreditAmount') {
      const cdccEarnedIncomeCap =
        filingStatus === 'married_joint'
          ? Math.min(toCents(taxpayerEarned), toCents(spouseEarned))
          : Math.max(0, Math.trunc(earnedIncomeCents));
      facts = {
        qualifying_individuals: Math.max(0, Math.min(50, Math.trunc(Number(qualifyingPeople) || 0))),
        employment_related_expenses: toCents(careExpenses),
        dependent_care_benefits_excluded: toCents(excludedBenefits),
        earned_income_cap: cdccEarnedIncomeCap,
        adjusted_gross_income: Math.max(0, Math.trunc(agiCents)),
        filing_status: filingStatus,
      };
    } else if (ruleKey === 'hsaDeductionLimit') {
      facts = {
        family_hdhp_coverage: familyHsa,
        eligible_months: Math.max(0, Math.min(12, Math.trunc(Number(eligibleMonths) || 0))),
        last_month_rule_eligible: lastMonthRule,
        age_at_year_end: Math.max(0, Math.min(120, Math.trunc(Number(ageAtYearEnd) || 0))),
        employer_hsa_contributions: toCents(employerHsa),
        taxpayer_hsa_contributions: toCents(taxpayerHsa),
      };
    } else if (ruleKey === 'saversCreditAmount') {
      facts = {
        qualified_retirement_savings_contributions: toCents(retirementContrib),
        adjusted_gross_income: Math.max(0, Math.trunc(agiCents)),
        filing_status: filingStatus,
      };
    } else if (ruleKey === 'ptcNetCreditAmount') {
      facts = {
        enrollment_premiums: toCents(enrollmentPremium),
        slcsp_premium: toCents(slcspPremium),
        required_household_contribution: toCents(requiredContrib),
        advance_ptc_paid: toCents(advancePtc),
      };
    } else {
      facts = {
        filing_status: filingStatus,
        adjusted_gross_income: Math.max(0, Math.trunc(agiCents)),
        modified_adjusted_gross_income: Math.max(0, Math.trunc(agiCents)),
        medical_expenses: toCents(medicalExpenses),
        salt_taxes_paid: toCents(saltPaid),
        mortgage_interest_paid: toCents(mortgageInterest),
        charitable_contributions: toCents(charityPaid),
      };
    }

    try {
      const data = await api.post<FederalFormCheckResult>('/api/vita/federal-form-check', {
        ruleKey,
        facts,
        on: onDate,
        verify: true,
      });
      setResult(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Federal form checks">
      <p>
        Check extra federal forms using the verified rules service before you build the return.
      </p>
      <div className="row">
        <Select
          label="Federal form rule"
          value={ruleKey}
          options={FORM_OPTIONS}
          onChange={(e) => {
            setRuleKey(e.target.value as FederalFormRuleKey);
            setResult(null);
            setError(null);
          }}
        />
      </div>

      {ruleKey === 'cdccCreditAmount' && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="row">
            <Input
              label="Qualifying children or dependents"
              type="number"
              min="0"
              max="50"
              step="1"
              value={qualifyingPeople}
              onChange={(e) => setQualifyingPeople(e.target.value)}
            />
            <Input
              label="Care expenses paid ($)"
              type="number"
              min="0"
              step="1"
              value={careExpenses}
              onChange={(e) => setCareExpenses(e.target.value)}
            />
            <Input
              label="Employer dependent care benefits ($)"
              type="number"
              min="0"
              step="1"
              value={excludedBenefits}
              onChange={(e) => setExcludedBenefits(e.target.value)}
            />
          </div>
          {filingStatus === 'married_joint' ? (
            <div style={{ marginTop: '0.5rem' }}>
              <p className="ui-hint" style={{ marginTop: 0 }}>
                Joint returns use the smaller of the two spouses&apos; earned incomes.
              </p>
              <div className="row">
                <Input
                  label="Taxpayer earned income ($)"
                  type="number"
                  min="0"
                  step="1"
                  value={taxpayerEarned}
                  onChange={(e) => setTaxpayerEarned(e.target.value)}
                />
                <Input
                  label="Spouse earned income ($)"
                  type="number"
                  min="0"
                  step="1"
                  value={spouseEarned}
                  onChange={(e) => setSpouseEarned(e.target.value)}
                />
              </div>
            </div>
          ) : null}
        </div>
      )}

      {ruleKey === 'hsaDeductionLimit' && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="row">
            <Input
              label="Eligible months"
              type="number"
              min="0"
              max="12"
              step="1"
              value={eligibleMonths}
              onChange={(e) => setEligibleMonths(e.target.value)}
            />
            <Input
              label="Age at year end"
              type="number"
              min="0"
              max="120"
              step="1"
              value={ageAtYearEnd}
              onChange={(e) => setAgeAtYearEnd(e.target.value)}
            />
            <Input
              label="Employer HSA contributions ($)"
              type="number"
              min="0"
              step="1"
              value={employerHsa}
              onChange={(e) => setEmployerHsa(e.target.value)}
            />
            <Input
              label="Your HSA contributions ($)"
              type="number"
              min="0"
              step="1"
              value={taxpayerHsa}
              onChange={(e) => setTaxpayerHsa(e.target.value)}
            />
          </div>
          <div className="row" style={{ marginTop: '0.5rem' }}>
            <Checkbox
              label="Family health plan coverage"
              checked={familyHsa}
              onChange={(e) => setFamilyHsa(e.target.checked)}
            />
            <Checkbox
              label="Full-year test under last-month rule"
              checked={lastMonthRule}
              onChange={(e) => setLastMonthRule(e.target.checked)}
            />
          </div>
        </div>
      )}

      {ruleKey === 'saversCreditAmount' && (
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <Input
            label="Retirement contributions ($)"
            type="number"
            min="0"
            step="1"
            value={retirementContrib}
            onChange={(e) => setRetirementContrib(e.target.value)}
          />
        </div>
      )}

      {ruleKey === 'ptcNetCreditAmount' && (
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <Input
            label="Annual plan premium ($)"
            type="number"
            min="0"
            step="1"
            value={enrollmentPremium}
            onChange={(e) => setEnrollmentPremium(e.target.value)}
          />
          <Input
            label="Benchmark plan (SLCSP) ($)"
            type="number"
            min="0"
            step="1"
            value={slcspPremium}
            onChange={(e) => setSlcspPremium(e.target.value)}
          />
          <Input
            label="Required household share ($)"
            type="number"
            min="0"
            step="1"
            value={requiredContrib}
            onChange={(e) => setRequiredContrib(e.target.value)}
          />
          <Input
            label="Advance credit already paid ($)"
            type="number"
            min="0"
            step="1"
            value={advancePtc}
            onChange={(e) => setAdvancePtc(e.target.value)}
          />
        </div>
      )}

      {ruleKey === 'scheduleAItemizedDeduction' && (
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <Input
            label="Medical expenses ($)"
            type="number"
            min="0"
            step="1"
            value={medicalExpenses}
            onChange={(e) => setMedicalExpenses(e.target.value)}
          />
          <Input
            label="State and local taxes ($)"
            type="number"
            min="0"
            step="1"
            value={saltPaid}
            onChange={(e) => setSaltPaid(e.target.value)}
          />
          <Input
            label="Mortgage interest ($)"
            type="number"
            min="0"
            step="1"
            value={mortgageInterest}
            onChange={(e) => setMortgageInterest(e.target.value)}
          />
          <Input
            label="Charity gifts ($)"
            type="number"
            min="0"
            step="1"
            value={charityPaid}
            onChange={(e) => setCharityPaid(e.target.value)}
          />
        </div>
      )}

      <div style={{ marginTop: '0.75rem' }}>
        <Button variant="secondary" loading={busy} onClick={onRunCheck}>
          Run form check
        </Button>
      </div>

      {error ? (
        <div style={{ marginTop: '0.75rem' }}>
          <Alert tone="warning" title="Could not run form check">
            {error}
          </Alert>
        </div>
      ) : null}

      {result ? (
        <div style={{ marginTop: '0.75rem' }}>
          {result.available ? (
            <Alert tone="info" title="Form check result">
              <strong>Result:</strong> {formatCents(result.value)}{' '}
              <Badge tone={result.z3Status === 'verified' ? 'success' : 'neutral'}>
                Z3: {result.z3Status}
              </Badge>
              <div className="muted" style={{ marginTop: '0.25rem' }}>
                Rule: <code>{result.ruleId}</code>
              </div>
            </Alert>
          ) : (
            <Alert tone="warning" title="rules-jawn service not configured">
              {result.reason ?? 'Set RULES_JAWN_API_URL to run live checks.'}
            </Alert>
          )}
        </div>
      ) : null}
    </Card>
  );
}
