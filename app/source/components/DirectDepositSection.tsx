import { Button, Card, Input, Select } from './ui-lite';
import {
  emptyDirectDeposit,
  emptyRefundAllocation,
  isValidAbaRoutingNumber,
  type DirectDepositForm,
  type FormErrors,
} from '../lib/returnForm';

interface DirectDepositSectionProps {
  value: DirectDepositForm | undefined;
  errors: FormErrors;
  onChange: (next: DirectDepositForm) => void;
  disabled?: boolean;
}

const ACCOUNT_TYPES = [
  { value: 'checking', label: 'Checking' },
  { value: 'savings', label: 'Savings' },
];

export default function DirectDepositSection({
  value,
  errors,
  onChange,
  disabled,
}: DirectDepositSectionProps) {
  const dd = value ?? emptyDirectDeposit();

  const updateAllocation = (
    idx: number,
    patch: Partial<DirectDepositForm['allocations'][number]>,
  ) => {
    onChange({
      ...dd,
      allocations: dd.allocations.map((alloc, i) => (i === idx ? { ...alloc, ...patch } : alloc)),
    });
  };

  return (
    <Card title="Refund delivery">
      <fieldset disabled={disabled}>
        <legend>Choose how to get your refund</legend>
        <div>
          <label>
            <input
              type="radio"
              name="refundMode"
              value="check"
              checked={dd.mode === 'check'}
              onChange={() => onChange({ ...dd, mode: 'check' })}
            />{' '}
            Paper check by mail
          </label>
        </div>
        <div>
          <label>
            <input
              type="radio"
              name="refundMode"
              value="single"
              checked={dd.mode === 'single'}
              onChange={() => onChange({ ...dd, mode: 'single' })}
            />{' '}
            Direct deposit to 1 bank account
          </label>
        </div>
        <div>
          <label>
            <input
              type="radio"
              name="refundMode"
              value="split_8888"
              checked={dd.mode === 'split_8888'}
              onChange={() =>
                onChange({
                  ...dd,
                  mode: 'split_8888',
                  allocations:
                    dd.allocations.length >= 2
                      ? dd.allocations
                      : [emptyRefundAllocation(), emptyRefundAllocation()],
                })
              }
            />{' '}
            Split refund across 2 or 3 accounts (Form 8888)
          </label>
        </div>
      </fieldset>

      {dd.mode === 'single' ? (
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <Input
            label="Bank routing number"
            hint="9 digits"
            inputMode="numeric"
            maxLength={9}
            autoComplete="off"
            value={dd.routingNumber}
            error={
              errors['directDeposit.routingNumber'] ??
              (dd.routingNumber.length === 9 && !isValidAbaRoutingNumber(dd.routingNumber)
                ? 'Routing check digit is invalid.'
                : undefined)
            }
            onChange={(e) => onChange({ ...dd, routingNumber: e.target.value.replace(/\D/g, '') })}
          />
          <Select
            label="Account type"
            options={ACCOUNT_TYPES}
            value={dd.accountType}
            onChange={(e) =>
              onChange({ ...dd, accountType: e.target.value === 'savings' ? 'savings' : 'checking' })
            }
          />
          <Input
            label="Account number"
            hint="1 to 17 letters or digits"
            autoComplete="off"
            value={dd.accountNumber}
            error={errors['directDeposit.accountNumber']}
            onChange={(e) => onChange({ ...dd, accountNumber: e.target.value.trim() })}
          />
        </div>
      ) : null}

      {dd.mode === 'split_8888' ? (
        <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.75rem' }}>
          {errors['directDeposit.allocations'] ? (
            <p className="ui-error-text" role="alert">{errors['directDeposit.allocations']}</p>
          ) : null}
          {dd.allocations.map((alloc, idx) => (
            <fieldset key={idx}>
              <legend>Account {idx + 1}</legend>
              <div className="row">
                <Input
                  label="Routing number"
                  inputMode="numeric"
                  maxLength={9}
                  autoComplete="off"
                  value={alloc.routingNumber}
                  error={errors[`directDeposit.allocations.${idx}.routingNumber`]}
                  onChange={(e) =>
                    updateAllocation(idx, { routingNumber: e.target.value.replace(/\D/g, '') })
                  }
                />
                <Select
                  label="Account type"
                  options={ACCOUNT_TYPES}
                  value={alloc.accountType}
                  onChange={(e) =>
                    updateAllocation(idx, {
                      accountType: e.target.value === 'savings' ? 'savings' : 'checking',
                    })
                  }
                />
                <Input
                  label="Account number"
                  autoComplete="off"
                  value={alloc.accountNumber}
                  error={errors[`directDeposit.allocations.${idx}.accountNumber`]}
                  onChange={(e) => updateAllocation(idx, { accountNumber: e.target.value.trim() })}
                />
                <Input
                  label="Dollar amount"
                  inputMode="decimal"
                  autoComplete="off"
                  value={alloc.amountDollars}
                  error={errors[`directDeposit.allocations.${idx}.amountDollars`]}
                  onChange={(e) => updateAllocation(idx, { amountDollars: e.target.value })}
                />
              </div>
              {dd.allocations.length > 2 ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      ...dd,
                      allocations: dd.allocations.filter((_, i) => i !== idx),
                    })
                  }
                >
                  Remove account {idx + 1}
                </Button>
              ) : null}
            </fieldset>
          ))}
          {dd.allocations.length < 3 ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={disabled}
                onClick={() =>
                  onChange({ ...dd, allocations: [...dd.allocations, emptyRefundAllocation()] })
                }
              >
                Add account 3
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
