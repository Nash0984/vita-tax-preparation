import { FORM_1040_LINES_2026, type StoredForm1040For2026 } from '@shared/form1040For2026';
import { formatCurrency } from '../lib/format';
import Form1040LineTable, { ChecksByHand } from './Form1040LineTable';

const outcome = (dollars: number) => (dollars < 0 ? `amount owed ${formatCurrency(-dollars)}` : `refund ${formatCurrency(dollars)}`);

/** The 2026 Form 1040 lines the app figured, with both results while Schedule 3-A is unanswered. */
export default function Form1040Lines2026({ figures }: { figures: StoredForm1040For2026 }) {
  const { lines, schedule3A, refundOrOwed, checks } = figures;
  return (
    <>
      <Form1040LineTable
        taxYear={2026}
        rows={FORM_1040_LINES_2026.map((row) => ({ ...row, amount: lines[row.key] }))}
        waiting="Waits for Schedule 3-A"
      />
      {schedule3A.answerNeeded ? (
        <>
          <p>
            <strong>The refund is not settled.</strong> {formatCurrency(schedule3A.refundedPart)} of the credits would be paid out, and that part
            depends on Schedule 3-A, which is still an IRS draft.
          </p>
          <ul>
            <li>If that part is paid out: {outcome(refundOrOwed.creditsPaidOut)}</li>
            <li>
              If it is not paid out:{' '}
              {outcome(refundOrOwed.creditsNotPaidOut)}
            </li>
          </ul>
        </>
      ) : null}
      <ChecksByHand checks={checks} />
    </>
  );
}
