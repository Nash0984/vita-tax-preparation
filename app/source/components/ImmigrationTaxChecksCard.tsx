import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Checkbox, Input, Select } from './ui-lite';
import { api, errorMessage } from '../lib/api';

type ImmigrationRuleKey =
  | 'ctcCreditBeforeTaxLimitWithSsn'
  | 'eitcCreditAmountWithSsn'
  | 'itinIsExpired'
  | 'residencySubstantialPresence';

interface ImmigrationCheckResult {
  available: boolean;
  ruleId: string;
  value: unknown;
  z3Status: string;
  citations?: string[];
  reason?: string;
}

const RULE_OPTIONS: ReadonlyArray<{ value: ImmigrationRuleKey; label: string }> = [
  {
    value: 'ctcCreditBeforeTaxLimitWithSsn',
    label: 'CTC & $500 Other Dependent Credit (SSN check)',
  },
  {
    value: 'eitcCreditAmountWithSsn',
    label: 'Earned Income Tax Credit (SSN eligibility)',
  },
  {
    value: 'itinIsExpired',
    label: 'ITIN expiration & Form W-7 renewal',
  },
  {
    value: 'residencySubstantialPresence',
    label: 'Substantial Presence Test (tax residency)',
  },
];

function formatRuleValue(ruleKey: ImmigrationRuleKey, value: unknown): string {
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'number') {
    if (
      ruleKey === 'ctcCreditBeforeTaxLimitWithSsn' ||
      ruleKey === 'eitcCreditAmountWithSsn'
    ) {
      return (value / 100).toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
      });
    }
    return String(value);
  }
  return value == null ? 'No result' : String(value);
}

function countDependentsByAge(dependents: ReadonlyArray<{ age: string }>): {
  under17: number;
  other: number;
} {
  let under17 = 0;
  let other = 0;
  for (const dep of dependents) {
    const trimmed = dep.age.trim();
    if (trimmed === '') continue;
    const age = Number(trimmed);
    if (!Number.isFinite(age) || age < 0) continue;
    if (age < 17) under17 += 1;
    else other += 1;
  }
  return { under17, other };
}

export default function ImmigrationTaxChecksCard({
  taxYear,
  filingStatus,
  dependents,
  earnedIncomeCents,
  agiCents,
}: {
  taxYear: number;
  filingStatus: string;
  dependents: ReadonlyArray<{ age: string }>;
  earnedIncomeCents: number;
  agiCents: number;
}) {
  const counts = countDependentsByAge(dependents);
  const [ruleKey, setRuleKey] = useState<ImmigrationRuleKey>(
    'ctcCreditBeforeTaxLimitWithSsn',
  );
  const [taxpayerValidSsn, setTaxpayerValidSsn] = useState(true);
  const [spouseValidSsn, setSpouseValidSsn] = useState(true);
  const [ssnChildren, setSsnChildren] = useState(String(counts.under17));
  const [itinChildren, setItinChildren] = useState('0');
  const [otherNonChildDependents, setOtherNonChildDependents] = useState(
    String(counts.other),
  );
  const [unusedYears, setUnusedYears] = useState('0');
  const [issuedBefore2013, setIssuedBefore2013] = useState(false);
  const [daysCurrent, setDaysCurrent] = useState('183');
  const [daysPrior, setDaysPrior] = useState('0');
  const [daysSecondPrior, setDaysSecondPrior] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImmigrationCheckResult | null>(null);

  useEffect(() => {
    const next = countDependentsByAge(dependents);
    setSsnChildren(String(next.under17));
    setOtherNonChildDependents(String(next.other));
  }, [dependents]);

  async function onRunCheck() {
    setBusy(true);
    setError(null);
    setResult(null);
    const onDate = `${taxYear}-12-31`;
    let facts: Record<string, boolean | number | string> = {};
    if (ruleKey === 'ctcCreditBeforeTaxLimitWithSsn') {
      facts = {
        filing_status: filingStatus,
        taxpayer_has_valid_ssn: taxpayerValidSsn,
        spouse_has_valid_ssn:
          filingStatus === 'married_joint' ? spouseValidSsn : false,
        children_under_17_with_valid_ssn: Math.max(0, Number(ssnChildren) || 0),
        children_under_17_without_valid_ssn: Math.max(
          0,
          Number(itinChildren) || 0,
        ),
        other_nonchild_dependents: Math.max(
          0,
          Number(otherNonChildDependents) || 0,
        ),
        modified_adjusted_gross_income: Math.max(0, agiCents),
      };
    } else if (ruleKey === 'eitcCreditAmountWithSsn') {
      facts = {
        filing_status: filingStatus,
        earned_income: Math.max(0, earnedIncomeCents),
        adjusted_gross_income: Math.max(0, agiCents),
        eitc_qualifying_children: Math.max(0, Number(ssnChildren) || 0),
        taxpayer_has_ssn_meeting_section_32_m_on_return: taxpayerValidSsn,
        spouse_has_ssn_meeting_section_32_m_on_return:
          filingStatus === 'married_joint' ? spouseValidSsn : false,
        nonresident_alien_for_any_portion_of_taxable_year: false,
        treated_as_resident_by_section_6013_g_or_h_election: false,
      };
    } else if (ruleKey === 'itinIsExpired') {
      facts = {
        consecutive_unused_tax_years: Math.max(0, Number(unusedYears) || 0),
        issued_before_2013_and_unrenewed: issuedBefore2013,
      };
    } else {
      facts = {
        days_present_current_year: Math.max(0, Number(daysCurrent) || 0),
        days_present_prior_year: Math.max(0, Number(daysPrior) || 0),
        days_present_second_prior_year: Math.max(
          0,
          Number(daysSecondPrior) || 0,
        ),
      };
    }

    try {
      const response = await api.post<ImmigrationCheckResult>(
        '/api/vita/immigration-check',
        { ruleKey, facts, on: onDate, verify: true },
      );
      setResult(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="SSN, ITIN, and stay checks">
      <p className="ui-hint" style={{ marginTop: 0 }}>
        Check SSN rules, expired ITINs, and days in the U.S. An ITIN-only child
        gets the $500 credit instead of the full child credit.
      </p>
      <div className="row">
        <Select
          label="Rule to check"
          value={ruleKey}
          onChange={(e) => {
            setRuleKey(e.target.value as ImmigrationRuleKey);
            setResult(null);
            setError(null);
          }}
          options={[...RULE_OPTIONS]}
        />
      </div>

      {(ruleKey === 'ctcCreditBeforeTaxLimitWithSsn' ||
        ruleKey === 'eitcCreditAmountWithSsn') && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="row">
            <Checkbox
              label="Taxpayer has work-valid SSN"
              checked={taxpayerValidSsn}
              onChange={(e) => setTaxpayerValidSsn(e.target.checked)}
            />
            {filingStatus === 'married_joint' ? (
              <Checkbox
                label="Spouse has work-valid SSN"
                checked={spouseValidSsn}
                onChange={(e) => setSpouseValidSsn(e.target.checked)}
              />
            ) : null}
          </div>
          <div className="row" style={{ marginTop: '0.5rem' }}>
            <Input
              label="Qualifying children with valid SSN"
              type="number"
              min="0"
              step="1"
              value={ssnChildren}
              onChange={(e) => setSsnChildren(e.target.value)}
            />
            {ruleKey === 'ctcCreditBeforeTaxLimitWithSsn' ? (
              <>
                <Input
                  label="Children with ITIN only ($500 ODC fallback)"
                  type="number"
                  min="0"
                  step="1"
                  value={itinChildren}
                  onChange={(e) => setItinChildren(e.target.value)}
                />
                <Input
                  label="Other non-child dependents"
                  type="number"
                  min="0"
                  step="1"
                  value={otherNonChildDependents}
                  onChange={(e) => setOtherNonChildDependents(e.target.value)}
                />
              </>
            ) : null}
          </div>
        </div>
      )}

      {ruleKey === 'itinIsExpired' && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="row">
            <Input
              label="Consecutive tax years ITIN was not used"
              type="number"
              min="0"
              step="1"
              value={unusedYears}
              onChange={(e) => setUnusedYears(e.target.value)}
            />
          </div>
          <div style={{ marginTop: '0.5rem' }}>
            <Checkbox
              label="ITIN issued before 2013 and not yet renewed"
              checked={issuedBefore2013}
              onChange={(e) => setIssuedBefore2013(e.target.checked)}
            />
          </div>
        </div>
      )}

      {ruleKey === 'residencySubstantialPresence' && (
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <Input
            label="Days in U.S. (current year)"
            type="number"
            min="0"
            max="366"
            step="1"
            value={daysCurrent}
            onChange={(e) => setDaysCurrent(e.target.value)}
          />
          <Input
            label="Days in U.S. (prior year)"
            type="number"
            min="0"
            max="366"
            step="1"
            value={daysPrior}
            onChange={(e) => setDaysPrior(e.target.value)}
          />
          <Input
            label="Days in U.S. (2 years prior)"
            type="number"
            min="0"
            max="366"
            step="1"
            value={daysSecondPrior}
            onChange={(e) => setDaysSecondPrior(e.target.value)}
          />
        </div>
      )}

      <div style={{ marginTop: '0.75rem' }}>
        <Button variant="secondary" loading={busy} onClick={onRunCheck}>
          Run rules-jawn check
        </Button>
      </div>

      {error ? (
        <div style={{ marginTop: '0.75rem' }}>
          <Alert tone="warning" title="Could not run rule check">
            {error}
          </Alert>
        </div>
      ) : null}

      {result ? (
        <div style={{ marginTop: '0.75rem' }}>
          {result.available ? (
            <Alert tone="info" title="rules-jawn evaluation">
              <strong>Result:</strong> {formatRuleValue(ruleKey, result.value)}{' '}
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
