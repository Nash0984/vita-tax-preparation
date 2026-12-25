/**
 * Maryland Form 502 (human-readable PDF) generator — STANDALONE VITA product.
 *
 * PDF generation via jsPDF is not available in this standalone product. The
 * exported TYPES are preserved because the XML generator imports them. Any
 * attempt to generate a PDF throws an explicit error.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type {
  TaxCalculationResult,
  TaxHouseholdInput,
} from './policyEngineTaxCalculation';

export interface Form502PersonalInfo {
  taxpayerFirstName: string;
  taxpayerLastName: string;
  taxpayerSSN: string;

  spouseFirstName?: string;
  spouseLastName?: string;
  spouseSSN?: string;

  streetAddress: string;
  aptNumber?: string;
  city: string;
  state: string;
  zipCode: string;
  county: string;

  dependents?: Array<{
    firstName: string;
    lastName: string;
    ssn: string;
    relationship: string;
  }>;

  marylandResident: boolean;
  yearsInMaryland?: number;
}

export interface MarylandSpecificInput {
  stateTaxRefund?: number;
  socialSecurityBenefits?: number;
  railroadRetirement?: number;
  pensionIncome?: number;
  propertyTaxPaid?: number;
  rentPaid?: number;
  childcareExpenses?: number;
  marylandWithholding?: number;
}

export interface Form502Options {
  taxYear: number;
  preparerName?: string;
  preparerPTIN?: string;
  preparationDate?: Date;
  includeWatermark?: boolean;
}

export interface MarylandTaxResult {
  federalAGI: number;
  marylandAdditions: number;
  marylandSubtractions: number;
  marylandAGI: number;

  marylandStandardDeduction: number;
  marylandItemizedDeduction: number;
  marylandDeduction: number;
  marylandTaxableIncome: number;

  marylandStateTax: number;
  countyTax: number;
  totalMarylandTax: number;

  marylandEITC: number;
  povertyLevelCredit: number;
  propertyTaxCredit: number;
  rentersTaxCredit: number;
  totalMarylandCredits: number;

  taxAfterCredits: number;
  marylandWithholding: number;
  marylandRefund: number;

  countyRate: number;
  effectiveMarylandRate: number;
}

export class Form502Generator {
  async generateForm502(
    personalInfo: Form502PersonalInfo,
    taxInput: TaxHouseholdInput,
    _federalTaxResult: TaxCalculationResult,
    marylandInput: MarylandSpecificInput & Partial<MarylandTaxResult>,
    options: Form502Options,
  ): Promise<{ pdf: Buffer; marylandTaxResult: MarylandTaxResult }> {
    const document = await PDFDocument.create();
    const page = document.addPage([612, 792]);
    const regular = await document.embedFont(StandardFonts.Helvetica);
    const bold = await document.embedFont(StandardFonts.HelveticaBold);
    let y = 752;
    const text = (value: unknown, fallback = '—'): string => {
      const printable =
        value === undefined || value === null || value === ''
          ? fallback
          : String(value);
      return printable.normalize('NFKD').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
    };
    const cents = (value: unknown): number => {
      const parsed = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const money = (value: unknown): string =>
      Math.abs(cents(value) / 100).toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
      });
    const rate = (value: unknown): string => {
      const parsed = Number(value);
      const percentage = Number.isFinite(parsed)
        ? Math.abs(parsed) <= 1
          ? parsed * 100
          : parsed
        : 0;
      return `${percentage.toFixed(2)}%`;
    };
    const draw = (
      value: unknown,
      x: number,
      atY: number,
      size = 9,
      font: PDFFont = regular,
      color = rgb(0.12, 0.16, 0.22),
    ) => {
      page.drawText(text(value), { x, y: atY, size, font, color });
    };
    const section = (label: string) => {
      y -= 12;
      page.drawRectangle({
        x: 40,
        y: y - 3,
        width: 532,
        height: 17,
        color: rgb(0.91, 0.94, 0.98),
      });
      draw(label, 48, y + 1, 9, bold, rgb(0.08, 0.22, 0.45));
      y -= 21;
    };
    const row = (label: string, value: unknown, right = false) => {
      draw(label, 48, y, 9, regular, rgb(0.25, 0.29, 0.35));
      draw(value, right ? 475 : 260, y, 9, right ? bold : regular);
      y -= 16;
    };
    const twoColumnRow = (
      leftLabel: string,
      leftValue: unknown,
      rightLabel: string,
      rightValue: unknown,
    ) => {
      draw(leftLabel, 48, y, 8.5, regular, rgb(0.25, 0.29, 0.35));
      draw(leftValue, 196, y, 8.5, regular);
      draw(rightLabel, 326, y, 8.5, regular, rgb(0.25, 0.29, 0.35));
      draw(rightValue, 475, y, 8.5, regular);
      y -= 16;
    };

    const result: MarylandTaxResult = {
      federalAGI: cents(
        marylandInput.federalAGI ??
          (_federalTaxResult as any).adjustedGrossIncome,
      ),
      marylandAdditions: cents(marylandInput.marylandAdditions),
      marylandSubtractions: cents(marylandInput.marylandSubtractions),
      marylandAGI: cents(marylandInput.marylandAGI),
      marylandStandardDeduction: cents(marylandInput.marylandStandardDeduction),
      marylandItemizedDeduction: cents(marylandInput.marylandItemizedDeduction),
      marylandDeduction: cents(marylandInput.marylandDeduction),
      marylandTaxableIncome: cents(marylandInput.marylandTaxableIncome),
      marylandStateTax: cents(marylandInput.marylandStateTax),
      countyTax: cents(marylandInput.countyTax),
      totalMarylandTax: cents(marylandInput.totalMarylandTax),
      marylandEITC: cents(marylandInput.marylandEITC),
      povertyLevelCredit: cents(marylandInput.povertyLevelCredit),
      propertyTaxCredit: cents(marylandInput.propertyTaxCredit),
      rentersTaxCredit: cents(marylandInput.rentersTaxCredit),
      totalMarylandCredits: cents(marylandInput.totalMarylandCredits),
      taxAfterCredits: cents(marylandInput.taxAfterCredits),
      marylandWithholding: cents(marylandInput.marylandWithholding),
      marylandRefund: cents(marylandInput.marylandRefund),
      countyRate: Number(marylandInput.countyRate) || 0,
      effectiveMarylandRate: Number(marylandInput.effectiveMarylandRate) || 0,
    };

    page.drawRectangle({
      x: 40,
      y: 704,
      width: 532,
      height: 48,
      color: rgb(0.05, 0.18, 0.36),
    });
    draw('Form 502', 54, 730, 20, bold, rgb(1, 1, 1));
    draw(
      'Maryland Resident Income Tax Return',
      54,
      714,
      9.5,
      regular,
      rgb(0.86, 0.91, 0.98),
    );
    draw(`Tax year ${options.taxYear}`, 474, 728, 10, bold, rgb(1, 1, 1));
    if (options.includeWatermark) {
      draw('DRAFT - NOT FOR FILING', 422, 710, 8, bold, rgb(1, 0.78, 0.3));
    }
    y = 688;

    section('Your information');
    row('Filing status', taxInput.filingStatus.replace(/_/g, ' '));
    twoColumnRow(
      'Taxpayer',
      `${personalInfo.taxpayerFirstName} ${personalInfo.taxpayerLastName}`,
      'Social Security number',
      personalInfo.taxpayerSSN,
    );
    if (taxInput.filingStatus === 'married_joint') {
      twoColumnRow(
        'Spouse',
        `${personalInfo.spouseFirstName || ''} ${personalInfo.spouseLastName || ''}`.trim(),
        'Social Security number',
        personalInfo.spouseSSN,
      );
    }
    row(
      'Address',
      [
        personalInfo.streetAddress,
        personalInfo.aptNumber && `Apt ${personalInfo.aptNumber}`,
      ]
        .filter(Boolean)
        .join(', '),
    );
    row(
      'City, state, ZIP',
      `${personalInfo.city}, ${personalInfo.state} ${personalInfo.zipCode}`,
    );
    twoColumnRow(
      'Maryland county',
      personalInfo.county,
      'Maryland resident',
      personalInfo.marylandResident ? 'Yes' : 'No',
    );

    section('Maryland income');
    twoColumnRow(
      'Federal adjusted gross income',
      money(result.federalAGI),
      'Maryland additions',
      money(result.marylandAdditions),
    );
    twoColumnRow(
      'Maryland subtractions',
      money(result.marylandSubtractions),
      'Maryland adjusted gross income',
      money(result.marylandAGI),
    );
    row('Maryland taxable income', money(result.marylandTaxableIncome), true);

    section('Deductions and tax');
    twoColumnRow(
      'Standard deduction',
      money(result.marylandStandardDeduction),
      'Itemized deduction',
      money(result.marylandItemizedDeduction),
    );
    row('Maryland deduction used', money(result.marylandDeduction));
    twoColumnRow(
      'Maryland state tax',
      money(result.marylandStateTax),
      'County tax',
      money(result.countyTax),
    );
    twoColumnRow(
      'County tax rate',
      rate(result.countyRate),
      'Total Maryland tax',
      money(result.totalMarylandTax),
    );

    section('Credits, payments, and result');
    twoColumnRow(
      'Maryland EITC',
      money(result.marylandEITC),
      'Poverty level credit',
      money(result.povertyLevelCredit),
    );
    twoColumnRow(
      'Property tax credit',
      money(result.propertyTaxCredit),
      'Renters tax credit',
      money(result.rentersTaxCredit),
    );
    twoColumnRow(
      'Total Maryland credits',
      money(result.totalMarylandCredits),
      'Tax after credits',
      money(result.taxAfterCredits),
    );
    row('Maryland withholding', money(result.marylandWithholding));
    row(
      result.marylandRefund >= 0
        ? 'Expected Maryland refund'
        : 'Maryland amount owed',
      money(result.marylandRefund),
      true,
    );
    row('Effective Maryland tax rate', rate(result.effectiveMarylandRate));

    page.drawLine({
      start: { x: 40, y: y - 3 },
      end: { x: 572, y: y - 3 },
      thickness: 0.6,
      color: rgb(0.75, 0.78, 0.82),
    });
    draw(
      'This printable copy is for your records. It is not proof of Maryland acceptance.',
      40,
      y - 18,
      8,
      regular,
      rgb(0.35, 0.39, 0.45),
    );
    draw(
      'Generated by VITA Tax Filing',
      40,
      28,
      8,
      regular,
      rgb(0.45, 0.48, 0.53),
    );
    draw(
      `Form 502 | ${options.taxYear}`,
      465,
      28,
      8,
      regular,
      rgb(0.45, 0.48, 0.53),
    );

    return {
      pdf: Buffer.from(await document.save()),
      marylandTaxResult: result,
    };
  }
}

export default Form502Generator;
