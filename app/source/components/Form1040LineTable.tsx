import { formatCurrency } from '../lib/format';

interface Props {
  taxYear: number;
  /** null is a line that cannot be figured yet. */
  rows: ReadonlyArray<{ key: string; line: string; label: string; amount: number | null }>;
  /** What to show in place of a line that cannot be figured yet. */
  waiting?: string;
}

/** Form 1040 lines in form order. Lines that are zero are left out. */
export default function Form1040LineTable({ taxYear, rows, waiting }: Props) {
  return (
    <>
      <table className="ui-table">
        <caption className="visually-hidden">{taxYear} Form 1040, line by line</caption>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">What it is</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows
            .filter(({ amount }) => amount !== 0)
            .map(({ key, line, label, amount }) => (
              <tr key={key}>
                <th scope="row">{line}</th>
                <td>{label}</td>
                <td>{amount === null ? waiting : formatCurrency(amount)}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <p className="muted">Lines that are zero are left out.</p>
    </>
  );
}

/** What the app does not ask about, for the preparer to check. */
export function ChecksByHand({ checks }: { checks: readonly string[] }) {
  if (checks.length === 0) return null;
  return (
    <>
      <p>Check these by hand:</p>
      <ul>
        {checks.map((check) => (
          <li key={check}>{check}</li>
        ))}
      </ul>
    </>
  );
}
