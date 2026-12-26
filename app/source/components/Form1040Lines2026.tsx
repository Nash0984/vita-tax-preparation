import { FORM_1040_LINES_2026, type StoredForm1040For2026 } from '@shared/form1040For2026';
import { formatCurrency } from '../lib/format';

const outcome = (dollars: number) => (dollars < 0 ? `amount owed ${formatCurrency(-dollars)}` : `refund ${formatCurrency(dollars)}`);

/** The 2026 Form 1040 lines the app figured, with both results while Schedule 3-A is unanswered. */
export default function Form1040Lines2026({ figures }: { figures: StoredForm1040For2026 }) {
  const { lines, schedule3A, refundOrOwed, checks } = figures;
  const shown = FORM_1040_LINES_2026.filter(({ key }) => lines[key] !== 0);
  return (
    <>
      <table className="ui-table">
        <caption className="visually-hidden">2026 Form 1040, line by line</caption>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">What it is</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ key, line, label }) => (
            <tr key={key}>
              <th scope="row">{line}</th>
              <td>{label}</td>
              <td>{lines[key] === null ? 'Waits for Schedule 3-A' : formatCurrency(lines[key]!)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Lines that are zero are left out.</p>
      {schedule3A.answerNeeded ? (
        <>
          <p>
            <strong>The refund is not settled.</strong> {formatCurrency(schedule3A.refundedPart)} of the credits would be paid out, and that part
            depends on Schedule 3-A, which is still an IRS draft.
          </p>
          <ul>
            <li>If that part is paid out: {outcome(refundOrOwed.creditsPaidOut)}</li>
            <li>If it is not paid out: {outcome(refundOrOwed.creditsNotPaidOut)}</li>
          </ul>
        </>
      ) : null}
      {checks.length > 0 ? (
        <>
          <p>Check these by hand:</p>
          <ul>
            {checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
