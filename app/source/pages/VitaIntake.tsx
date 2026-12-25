import { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { z } from 'zod';
import {
  Alert,
  Button,
  Card,
  Input,
  Select,
  useToast,
} from '../components/ui-lite';
import { api, errorMessage } from '../lib/api';
import { useRouter } from '../lib/router';

const FILING_STATUS_OPTIONS = [
  { value: 'single', label: 'Single' },
  { value: 'married_joint', label: 'Married, filing together' },
  { value: 'married_separate', label: 'Married, filing separately' },
  { value: 'head_of_household', label: 'Head of household' },
  { value: 'widow', label: 'Qualifying surviving spouse' },
];

const householdSchema = z.object({
  firstName: z.string().trim().min(1, 'Please enter your first name.'),
  lastName: z.string().trim().min(1, 'Please enter your last name.'),
  filingStatus: z.string().min(1, 'Please choose a filing status.'),
  dependents: z
    .string()
    .refine((v) => v === '' || (!Number.isNaN(Number(v)) && Number(v) >= 0), {
      message: 'Enter 0 or a whole number.',
    }),
});

const incomeSchema = z.object({
  wages: z.string().refine((v) => v === '' || !Number.isNaN(Number(v)), {
    message: 'Enter a dollar amount, like 24000.',
  }),
  interest: z.string().refine((v) => v === '' || !Number.isNaN(Number(v)), {
    message: 'Enter a dollar amount, like 120.',
  }),
  otherIncome: z.string().refine((v) => v === '' || !Number.isNaN(Number(v)), {
    message: 'Enter a dollar amount.',
  }),
});

type Errors = Record<string, string>;

export default function VitaIntake() {
  const { navigate } = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});

  const [household, setHousehold] = useState({
    firstName: '',
    lastName: '',
    filingStatus: '',
    dependents: '',
  });
  const [income, setIncome] = useState({
    wages: '',
    interest: '',
    otherIncome: '',
  });

  function zodErrors(err: z.ZodError): Errors {
    const out: Errors = {};
    for (const issue of err.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && !out[key]) out[key] = issue.message;
    }
    return out;
  }

  function goToIncome() {
    const result = householdSchema.safeParse(household);
    if (!result.success) {
      setErrors(zodErrors(result.error));
      return;
    }
    setErrors({});
    setStep(2);
  }

  async function submit() {
    const result = incomeSchema.safeParse(income);
    if (!result.success) {
      setErrors(zodErrors(result.error));
      return;
    }
    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    try {
      await api.post('/api/intake', {
        household: {
          firstName: household.firstName.trim(),
          lastName: household.lastName.trim(),
          filingStatus: household.filingStatus,
          dependents:
            household.dependents === '' ? 0 : Number(household.dependents),
        },
        income: {
          wages: income.wages === '' ? 0 : Number(income.wages),
          interest: income.interest === '' ? 0 : Number(income.interest),
          otherIncome:
            income.otherIncome === '' ? 0 : Number(income.otherIncome),
        },
      });
      toast.success(
        'Your information was saved. A volunteer will prepare your return.',
      );
      navigate('/dashboard');
    } catch (err) {
      setSubmitError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Helmet>
        <title>Start your return - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Start your tax return</h1>
      <p className="muted">
        Answer a few questions. A trained volunteer will use your answers to
        prepare your return. You do not need to upload any documents here.
      </p>

      <ol
        className="row"
        aria-label="Steps"
        style={{ listStyle: 'none', padding: 0, gap: '1rem' }}
      >
        <li aria-current={step === 1 ? 'step' : undefined}>
          <strong>Step 1:</strong> Your household
        </li>
        <li aria-current={step === 2 ? 'step' : undefined}>
          <strong>Step 2:</strong> Your income
        </li>
      </ol>

      {submitError ? (
        <div style={{ marginBottom: '1rem' }}>
          <Alert tone="danger" title="We could not save your answers">
            {submitError}
          </Alert>
        </div>
      ) : null}

      {step === 1 ? (
        <Card title="Step 1 of 2: About your household">
          <Input
            label="First name"
            value={household.firstName}
            required
            error={errors.firstName}
            onChange={(e) =>
              setHousehold({ ...household, firstName: e.target.value })
            }
          />
          <Input
            label="Last name"
            value={household.lastName}
            required
            error={errors.lastName}
            onChange={(e) =>
              setHousehold({ ...household, lastName: e.target.value })
            }
          />
          <Select
            label="Filing status"
            hint="How you plan to file. A volunteer can help if you are not sure."
            placeholder="Choose one"
            options={FILING_STATUS_OPTIONS}
            value={household.filingStatus}
            required
            error={errors.filingStatus}
            onChange={(e) =>
              setHousehold({ ...household, filingStatus: e.target.value })
            }
          />
          <Input
            label="Number of dependents"
            hint="People you support, such as children. Enter 0 if none."
            type="number"
            min={0}
            inputMode="numeric"
            value={household.dependents}
            error={errors.dependents}
            onChange={(e) =>
              setHousehold({ ...household, dependents: e.target.value })
            }
          />
          <div style={{ marginTop: '1.25rem' }} className="row">
            <Button onClick={goToIncome}>Next: your income</Button>
          </div>
          <p className="ui-hint" style={{ marginTop: '1rem' }}>
            Please do not enter Social Security numbers here. A volunteer will
            collect them safely in person.
          </p>
        </Card>
      ) : null}

      {step === 2 ? (
        <Card title="Step 2 of 2: Your income">
          <p className="muted">
            Enter what you can. Use the amounts from your tax forms (like a
            W-2). You can leave a box blank if it does not apply.
          </p>
          <Input
            label="Wages from jobs (W-2)"
            hint="Total wages before taxes. Dollars only, like 24000."
            type="number"
            inputMode="decimal"
            min={0}
            value={income.wages}
            error={errors.wages}
            onChange={(e) => setIncome({ ...income, wages: e.target.value })}
          />
          <Input
            label="Interest income (1099-INT)"
            hint="Interest from a bank. Leave blank if none."
            type="number"
            inputMode="decimal"
            min={0}
            value={income.interest}
            error={errors.interest}
            onChange={(e) => setIncome({ ...income, interest: e.target.value })}
          />
          <Input
            label="Other income"
            hint="Any other money you earned this year."
            type="number"
            inputMode="decimal"
            min={0}
            value={income.otherIncome}
            error={errors.otherIncome}
            onChange={(e) =>
              setIncome({ ...income, otherIncome: e.target.value })
            }
          />
          <div style={{ marginTop: '1.25rem' }} className="row">
            <Button variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button onClick={submit} loading={submitting}>
              Submit my information
            </Button>
          </div>
        </Card>
      ) : null}
    </>
  );
}
