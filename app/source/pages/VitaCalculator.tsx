import { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Alert, Button, Card, Input } from '../components/ui-lite';
import StandaloneCapabilityUnavailable from './StandaloneCapabilityUnavailable';

export default function VitaCalculator() {
  const [income, setIncome] = useState('');
  const [submitted, setSubmitted] = useState(false);

  if (submitted) {
    return (
      <StandaloneCapabilityUnavailable
        title="Tax estimate (not available yet)"
        summary="This page will estimate tax from the VITA tax rules for the year."
        reason="The tax estimate is not part of this release. No estimate was made and no data was sent."
        nextStep="Use Start return to prepare the return."
      />
    );
  }

  return (
    <>
      <Helmet>
        <title>Tax estimate (not available yet) - VITA Tax Filing</title>
        <meta
          name="description"
          content="The VITA tax estimate is not available yet."
        />
      </Helmet>
      <div className="page-stack">
        <h1 className="page-title">Tax estimate (not available yet)</h1>
        <Alert tone="warning" title="Tax estimate not available yet">
          No estimate is made yet. The tax rules for each year must be loaded
          first.
        </Alert>
        <Card title="Start an estimate">
          <Input
            label="Annual income"
            type="number"
            min="0"
            value={income}
            onChange={(event) => setIncome(event.target.value)}
            hint="This number is not sent anywhere."
          />
          <Button
            type="button"
            disabled={!income}
            onClick={() => setSubmitted(true)}
          >
            Check service availability
          </Button>
        </Card>
      </div>
    </>
  );
}
