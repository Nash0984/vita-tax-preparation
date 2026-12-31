import { useState } from 'react';
import { Alert, Badge, Button, Checkbox } from './ui-lite';
import { api, ApiError, errorMessage } from '../lib/api';

interface ScreenedProgram {
  program: 'snap' | 'summer_ebt' | 'ssi' | 'pa_ptrr';
  label: string;
  likelyEligible: boolean;
  estimatedBenefitDollars: number | null;
  period: 'monthly' | 'annual' | 'summer';
  thresholdDollars: number;
  citation: string;
  reason: string;
}

interface BenefitsScreeningResponse {
  intakeSessionId: string;
  taxYear: number;
  stateCode: string;
  householdSize: number;
  annualIncomeDollars: number;
  programs: ScreenedProgram[];
  consent: {
    granted: boolean;
    requiredFormVersion: string;
    canGrantBeforeSignature: boolean;
    returnId: string | null;
  };
  disclaimer: string;
}

export interface BenefitsCrossEnrollmentCardProps {
  intakeSessionId: string;
  returnId?: string;
  returnStatus?: string;
  householdSize?: number;
  stateCode?: string;
}

function periodLabel(period: ScreenedProgram['period']): string {
  if (period === 'monthly') return 'per month';
  if (period === 'summer') return 'per summer';
  return 'per year';
}

export default function BenefitsCrossEnrollmentCard({
  intakeSessionId,
  returnId,
  householdSize,
  stateCode,
}: BenefitsCrossEnrollmentCardProps) {
  const [result, setResult] = useState<BenefitsScreeningResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [referralBusy, setReferralBusy] = useState(false);
  const [referralNotice, setReferralNotice] = useState<string | null>(null);
  const [referralError, setReferralError] = useState<string | null>(null);

  async function runCheck() {
    setLoading(true);
    setError(null);
    setReferralNotice(null);
    setReferralError(null);
    try {
      const data = await api.get<BenefitsScreeningResponse>(
        `/api/vita/benefits-screening/${encodeURIComponent(intakeSessionId)}`,
      );
      setResult(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function sendReferral(needsConsent: boolean) {
    if (!result) return;
    setReferralBusy(true);
    setReferralNotice(null);
    setReferralError(null);
    try {
      const targetReturnId = result.consent.returnId ?? returnId ?? null;
      if (needsConsent && targetReturnId) {
        await api.post('/api/consent', {
          returnId: targetReturnId,
          consentType: 'benefits_cross_enrollment',
          agreed: true,
        });
      }
      await api.post('/api/integrations/iee/benefit-screening-referral', {
        intakeSessionId,
        jurisdictionCode: result.stateCode || stateCode || undefined,
        householdSize: result.householdSize || householdSize || 1,
      });
      setResult({
        ...result,
        consent: { ...result.consent, granted: true },
      });
      setReferralNotice('Referral created. Keep your copy for your records.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setReferralNotice('Benefit referral sending is not turned on for this site yet.');
      } else {
        setReferralError(errorMessage(err));
      }
    } finally {
      setReferralBusy(false);
    }
  }

  return (
    <div style={{ marginTop: '1rem' }}>
      <h3 className="section-title">Benefits check</h3>
      {!result ? (
        <div>
          <p className="ui-hint" style={{ marginTop: 0 }}>
            See if your household may qualify for SNAP, Summer EBT, SSI, or PA rebates.
          </p>
          <Button variant="secondary" onClick={runCheck} loading={loading}>
            Check benefits eligibility
          </Button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.5rem' }}>
            {result.programs.map((item) => (
              <li key={item.program}>
                <div className="row" style={{ gap: '0.5rem', alignItems: 'center' }}>
                  <strong>{item.label}</strong>
                  <Badge tone={item.likelyEligible ? 'success' : 'neutral'}>
                    {item.likelyEligible ? 'Likely eligible' : 'Above limit'}
                  </Badge>
                </div>
                {item.likelyEligible && item.estimatedBenefitDollars !== null ? (
                  <div>
                    Up to ${item.estimatedBenefitDollars.toLocaleString('en-US')}{' '}
                    {periodLabel(item.period)}
                  </div>
                ) : null}
                <div className="ui-hint">
                  {item.reason} ({item.citation})
                </div>
              </li>
            ))}
          </ul>
          <p className="ui-hint" style={{ margin: 0 }}>
            {result.disclaimer}
          </p>

          {result.consent.granted ? (
            <div>
              <Button
                variant="secondary"
                loading={referralBusy}
                onClick={() => sendReferral(false)}
              >
                Send benefit referral
              </Button>
            </div>
          ) : result.consent.returnId && result.consent.canGrantBeforeSignature ? (
            <div style={{ display: 'grid', gap: '0.5rem' }}>
              <Checkbox
                label="I agree to share my income and household size for a benefits check (IRC 7216)."
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <div>
                <Button
                  variant="secondary"
                  loading={referralBusy}
                  disabled={!consentChecked}
                  onClick={() => sendReferral(true)}
                >
                  Grant consent and send benefit referral
                </Button>
              </div>
            </div>
          ) : null}

          {referralNotice ? (
            <Alert tone="info" title="Benefits referral">
              {referralNotice}
            </Alert>
          ) : null}
          {referralError ? (
            <Alert tone="danger" title="Could not send benefit referral">
              {referralError}
            </Alert>
          ) : null}
        </div>
      )}

      {error ? (
        <div style={{ marginTop: '0.5rem' }}>
          <Alert tone="danger" title="Could not run benefits check">
            {error}
          </Alert>
        </div>
      ) : null}
    </div>
  );
}
