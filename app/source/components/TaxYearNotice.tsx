import { Alert } from './ui-lite';
import { taxYearNotice } from '@shared/taxYears';

const longDate = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

/** What a return for this tax year still waits on. Shows nothing for a year the IRS already takes. */
export default function TaxYearNotice({ taxYear }: { taxYear: number | null | undefined }) {
  const notice = taxYear ? taxYearNotice(taxYear) : null;
  if (!notice) return null;
  return (
    <Alert tone="warning" title={notice.title}>
      <p>{notice.summary}</p>
      <p>Still to come:</p>
      <ul>
        {notice.waitsOn.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p>Checked {longDate(notice.checkedOn)}.</p>
    </Alert>
  );
}
