import { FORM_1040_LINES_2025, type StoredForm1040For2025 } from '@shared/form1040For2025';
import Form1040LineTable, { ChecksByHand } from './Form1040LineTable';

/** The 2025 Form 1040 lines the app figured. */
export default function Form1040Lines2025({ figures }: { figures: StoredForm1040For2025 }) {
  return (
    <>
      <Form1040LineTable taxYear={2025} rows={FORM_1040_LINES_2025.map((row) => ({ ...row, amount: figures.lines[row.key] }))} />
      <ChecksByHand checks={figures.checks} />
    </>
  );
}
