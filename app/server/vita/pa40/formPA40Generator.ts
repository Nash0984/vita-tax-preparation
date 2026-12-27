import { jsPDF } from 'jspdf';
import {
  getIncomeTaxPolicyValue,
  getIncomeTaxPolicyValueAsOfDate,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';
import type { TaxCalculationResult, TaxHouseholdInput } from './taxFormTypes';
import { logger } from '../../platform/logger.service';
import { maskSsn } from '../privacy/ssnHash';

/**
 * Pennsylvania Form PA-40 PDF Generator
 *
 * Generates printable Pennsylvania Form PA-40 (Pennsylvania Personal Income Tax Return) PDF
 * from federal Form 1040 data and JAWN calculations.
 *
 * Features:
 * - Pennsylvania taxable income (flat 3.07% rate — no progressive brackets)
 * - Eight PA classes of income: compensation, interest, dividends, net profit,
 *   net gain/loss from property, rents/royalties/patents, estate/trust, gambling
 * - PA Tax Forgiveness Credit (Schedule SP) for low-income filers
 * - Working Pennsylvanians Tax Credit: 10% of federal EITC for TY2025
 * - Philadelphia Wage Tax (Sterling Act) supplemental schedule for Philly residents/workers
 * - Professional PDF layout matching PA Department of Revenue format
 * - DRAFT watermark for navigator review
 *
 * Three-layer return structure for Philadelphia filers:
 *   1. Federal Form 1040 (IRS MeF)
 *   2. Pennsylvania Form PA-40 (PA DOR e-file)
 *   3. Philadelphia Wage Tax / NPT reconciliation (Sterling Act — 53 P.S. § 15971)
 *
 * Supports jawn_vita workflow: Federal → State (PA-40) → City (Philly Wage Tax) → Review → PDF
 *
 * Sources:
 *   PA Form PA-40 Instructions (TY2025)
 *   72 P.S. § 7303 — PA taxable income classes
 *   72 P.S. § 7302 — PA flat tax rate (imposition of tax)
 *   72 P.S. § 7304 — Tax Forgiveness Credit (Schedule SP; special tax provisions for poverty)
 *   72 P.S. § 8701-F — Educational Improvement Tax Credit (business credit program; PA has no personal EITC).
 *   53 P.S. § 15971 — Philadelphia Sterling Act (wage tax; 3.74% resident / 3.43% nonresident FY2025)
 */

export interface FormPA40PersonalInfo {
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

  /** Whether the taxpayer lives within the City of Philadelphia (triggers Sterling Act schedule). */
  philadelphiaResident: boolean;
  /** Whether the taxpayer works in Philadelphia but lives elsewhere (non-resident wage tax). */
  philadelphiaNonResidentWorker?: boolean;

  dependents?: Array<{
    firstName: string;
    lastName: string;
    ssn: string;
    relationship: string;
  }>;
}

export interface PennsylvaniaSpecificInput {
  /** Compensation (W-2 wages, tips, salaries). PA Class 1. */
  compensationIncome?: number;

  /** Interest income. PA Class 2. */
  interestIncome?: number;

  /** Dividend income. PA Class 3. */
  dividendIncome?: number;

  /** Net profit from business/profession (Schedule C equivalent). PA Class 4. */
  netBusinessProfit?: number;

  /** Net gain/loss from sale of property (Schedule D equivalent). PA Class 5. */
  netGainFromProperty?: number;

  /** Net income/loss from rents, royalties, patents, copyrights. PA Class 6. */
  rentalRoyaltyIncome?: number;

  /** Income from estates and trusts. PA Class 7. */
  estateTrustIncome?: number;

  /** Gambling/lottery winnings. PA Class 8. */
  gamblingWinnings?: number;

  /** PA income tax withheld (from W-2 Box 17). */
  paWithholding?: number;

  /** Estimated tax payments made to PA DOR. */
  estimatedPayments?: number;

  /**
   * Philadelphia Wage Tax already withheld by employer (Box 19 or City W-2).
   * Only relevant for Philadelphia residents or non-residents working in Philly.
   */
  phillyWageTaxWithheld?: number;

  /**
   * Wages subject to Philadelphia Wage Tax (may differ from total compensation
   * if taxpayer has non-Philadelphia-source wages).
   */
  phillyTaxableWages?: number;
  /** TY2025 pay-date wage totals needed for the two Philadelphia rates. */
  phillyTaxableWagesBeforeJuly1?: number;
  phillyTaxableWagesOnOrAfterJuly1?: number;
  /** Exact Schedule SP line 11 amount, already rounded to whole dollars. */
  taxForgivenessEligibilityIncomeDollars?: number;
  /** PA-specific status; do not infer it from the federal filing status. */
  taxForgivenessFilingCategory?:
    | 'unmarried_separated_deceased'
    | 'married';
  /** Qualifying dependent children claimed on the PA return. */
  taxForgivenessDependentChildren?: number;
  /** PA-40 line 22 resident credit, sourced from the completed state return. */
  paResidentCredit?: number;
}

export interface FormPA40Options {
  taxYear: number;
  preparerName?: string;
  preparerPTIN?: string;
  preparationDate?: Date;
  includeWatermark?: boolean;
  includePhillySchedule?: boolean;
}

export interface PAIncomeBreakdown {
  compensationIncome: number;
  interestIncome: number;
  dividendIncome: number;
  netBusinessProfit: number;
  netGainFromProperty: number;
  rentalRoyaltyIncome: number;
  estateTrustIncome: number;
  gamblingWinnings: number;
  totalPAIncome: number;
}

export interface PACredits {
  paResidentCredit: number;
  paTaxForgiveness: number;
  workingPennsylvaniansTaxCredit: number;
  totalCredits: number;
  forgivenessPct: number;
  workingPennsylvaniansTaxCreditPercent: number;
}

export interface PhillyWageTaxResult {
  taxableWages: number;
  rate: number;
  grossWageTaxLiability: number;
  wageTaxWithheld: number;
  balanceDueOrRefund: number;
  isResident: boolean;
}

export interface PATaxResult {
  income: PAIncomeBreakdown;
  totalPATaxableIncome: number;
  paStateTax: number;
  paFlatTaxRate: number;
  paResidentCredit: number;
  credits: PACredits;
  taxAfterCredits: number;
  paWithholding: number;
  estimatedPayments: number;
  totalPayments: number;
  refund: number;
  effectivePARate: number;
  phillyWageTax?: PhillyWageTaxResult;
}

/**
 * A negative amount on a PA class that cannot hold a loss. The 2025 PA-40
 * instructions: "Under PA law, losses may only be reported on Lines 4, 5, and 6."
 */
export class PennsylvaniaIncomeClassError extends Error {
  readonly field: string;
  constructor(field: string) {
    super(
      `${field} is negative. Under PA law, losses may only be reported on lines 4, 5, and 6 of the PA-40 (2025 PA-40 instructions).`,
    );
    this.name = 'PennsylvaniaIncomeClassError';
    this.field = field;
  }
}

export class FormPA40Generator {
  private doc!: jsPDF;
  private readonly pageWidth = 8.5 * 72;
  private readonly pageHeight = 11 * 72;
  private readonly margin = 0.5 * 72;
  private readonly lineHeight = 14;
  private currentY = this.margin;

  /**
   * Calculate Pennsylvania income tax from household financial data.
   */
  calculatePATax(
    federalTaxResult: TaxCalculationResult,
    paInput: PennsylvaniaSpecificInput,
    taxYear: number,
  ): PATaxResult {
    const income = this.buildIncomeBreakdown(federalTaxResult, paInput);
    const totalPATaxableIncome = income.totalPAIncome;
    const paFlatTaxRate = getIncomeTaxPolicyValue<number>(
      'pa.income_tax.flat_rate',
      'PA',
      taxYear,
      'decimal rate',
    );
    const paStateTax = Math.max(0, totalPATaxableIncome * paFlatTaxRate);
    const roundedPAStateTax = Math.round(paStateTax);
    const paResidentCredit = paInput.paResidentCredit;
    const residentCreditLookup = {
      key: 'pa.tax.resident_credit',
      jurisdictionCode: 'PA',
      asOfDate: `${taxYear}-12-31`,
    };
    if (
      paResidentCredit === undefined ||
      !Number.isFinite(paResidentCredit) ||
      paResidentCredit < 0
    ) {
      throw new ManualReviewRequiredError(residentCreditLookup, 'missing');
    }
    const credits = this.calculateCredits(
      roundedPAStateTax,
      paResidentCredit,
      federalTaxResult.eitc,
      paInput,
      taxYear,
    );

    const taxAfterCredits = Math.max(
      0,
      roundedPAStateTax - credits.paResidentCredit - credits.paTaxForgiveness,
    );

    const paWithholding = paInput.paWithholding || 0;
    const estimatedPayments = paInput.estimatedPayments || 0;
    const totalPayments =
      paWithholding + estimatedPayments + credits.workingPennsylvaniansTaxCredit;

    const refund = totalPayments - taxAfterCredits;
    const effectivePARate =
      totalPATaxableIncome > 0
        ? (roundedPAStateTax / totalPATaxableIncome) * 100
        : 0;

    const result: PATaxResult = {
      income,
      totalPATaxableIncome,
      paStateTax: roundedPAStateTax,
      paFlatTaxRate,
      paResidentCredit,
      credits,
      taxAfterCredits,
      paWithholding,
      estimatedPayments,
      totalPayments,
      refund,
      effectivePARate,
    };

    return result;
  }

  /**
   * Calculate Philadelphia Wage Tax for residents (Sterling Act, 53 P.S. § 15971).
   *
   * Philadelphia imposes a wage tax on:
   *   - All Philadelphia residents on all wages regardless of where earned
   *   - Non-residents for wages earned within Philadelphia
   *
   * The Sterling Act permits Philadelphia to impose the wage tax but restricts
   * the net cost to the amount not already covered by out-of-city/state credits.
   */
  calculatePhillyWageTax(
    paInput: PennsylvaniaSpecificInput,
    personalInfo: FormPA40PersonalInfo,
    taxYear: number,
  ): PhillyWageTaxResult {
    const isResident = personalInfo.philadelphiaResident;
    const firstHalfWages = paInput.phillyTaxableWagesBeforeJuly1;
    const secondHalfWages = paInput.phillyTaxableWagesOnOrAfterJuly1;
    const lookup = {
      key: 'philadelphia.wage_tax.rate',
      jurisdictionCode: 'PHL',
      asOfDate: `${taxYear}-12-31`,
    };
    if (
      firstHalfWages === undefined ||
      secondHalfWages === undefined ||
      !Number.isFinite(firstHalfWages) ||
      !Number.isFinite(secondHalfWages) ||
      firstHalfWages < 0 ||
      secondHalfWages < 0
    ) {
      throw new ManualReviewRequiredError(lookup, 'missing');
    }
    const rateKey = isResident
      ? 'philadelphia.wage_tax.resident_rate'
      : 'philadelphia.wage_tax.nonresident_rate';
    const firstHalfRate = getIncomeTaxPolicyValueAsOfDate<number>(
      rateKey,
      'PHL',
      `${taxYear}-06-30`,
      'decimal rate',
    );
    const secondHalfRate = getIncomeTaxPolicyValueAsOfDate<number>(
      rateKey,
      'PHL',
      `${taxYear}-12-31`,
      'decimal rate',
    );
    const taxableWages = firstHalfWages + secondHalfWages;
    if (
      paInput.phillyTaxableWages !== undefined &&
      Math.abs(paInput.phillyTaxableWages - taxableWages) >= 0.01
    ) {
      throw new ManualReviewRequiredError(lookup, 'invalid');
    }
    const grossWageTaxLiability =
      firstHalfWages * firstHalfRate + secondHalfWages * secondHalfRate;
    const rate =
      taxableWages > 0 ? grossWageTaxLiability / taxableWages : 0;
    const wageTaxWithheld = paInput.phillyWageTaxWithheld || 0;
    const balanceDueOrRefund = wageTaxWithheld - grossWageTaxLiability;

    return {
      taxableWages,
      rate,
      grossWageTaxLiability,
      wageTaxWithheld,
      balanceDueOrRefund,
      isResident,
    };
  }

  /**
   * Generate PA-40 PDF (optionally with Philadelphia Wage Tax schedule).
   */
  async generateFormPA40(
    personalInfo: FormPA40PersonalInfo,
    taxInput: TaxHouseholdInput,
    federalTaxResult: TaxCalculationResult,
    paInput: PennsylvaniaSpecificInput,
    options: FormPA40Options,
  ): Promise<{ pdf: Buffer; paTaxResult: PATaxResult }> {
    const paTaxResult = this.calculatePATax(
      federalTaxResult,
      paInput,
      options.taxYear,
    );

    if (
      (personalInfo.philadelphiaResident ||
        personalInfo.philadelphiaNonResidentWorker) &&
      options.includePhillySchedule !== false
    ) {
      paTaxResult.phillyWageTax = this.calculatePhillyWageTax(
        paInput,
        personalInfo,
        options.taxYear,
      );
    }

    this.doc = new jsPDF({
      orientation: 'portrait',
      unit: 'pt',
      format: 'letter',
    });
    this.currentY = this.margin;

    if (options.includeWatermark !== false) {
      this.addWatermark();
    }

    this.drawFormHeader(options.taxYear);
    this.drawPersonalInfo(personalInfo, taxInput.filingStatus);
    this.drawIncomeSection(paTaxResult.income);
    this.drawTaxSection(paTaxResult);
    this.drawCreditsSection(paTaxResult.credits, paTaxResult.taxAfterCredits);
    this.drawPaymentsRefundSection(paTaxResult);
    this.drawSignatureSection(options);

    if (options.preparerName) {
      this.drawPreparerInfo(options);
    }

    if (paTaxResult.phillyWageTax) {
      this.addPhillyWageTaxSchedule(
        paTaxResult.phillyWageTax,
        personalInfo,
        options.taxYear,
      );
    }

    const pdfBuffer = Buffer.from(this.doc.output('arraybuffer'));
    logger.info('[FormPA40Generator] PA-40 PDF generated', {
      taxYear: options.taxYear,
      totalIncome: paTaxResult.totalPATaxableIncome,
      tax: paTaxResult.paStateTax,
      includesPhilly: !!paTaxResult.phillyWageTax,
    });

    return { pdf: pdfBuffer, paTaxResult };
  }

  private buildIncomeBreakdown(
    federalTaxResult: TaxCalculationResult,
    paInput: PennsylvaniaSpecificInput,
  ): PAIncomeBreakdown {
    const w2Income = federalTaxResult.totalIncome;

    const compensationIncome = paInput.compensationIncome ?? w2Income;
    const interestIncome = paInput.interestIncome ?? 0;
    const dividendIncome = paInput.dividendIncome ?? 0;
    const netBusinessProfit = paInput.netBusinessProfit ?? 0;
    const netGainFromProperty = paInput.netGainFromProperty ?? 0;
    const rentalRoyaltyIncome = paInput.rentalRoyaltyIncome ?? 0;
    const estateTrustIncome = paInput.estateTrustIncome ?? 0;
    const gamblingWinnings = paInput.gamblingWinnings ?? 0;

    // Classes 1, 2, 3, 7 and 8 cannot hold a loss.
    (
      [
        ['compensationIncome', compensationIncome],
        ['interestIncome', interestIncome],
        ['dividendIncome', dividendIncome],
        ['estateTrustIncome', estateTrustIncome],
        ['gamblingWinnings', gamblingWinnings],
      ] as const
    ).forEach(([field, amount]) => {
      if (amount < 0) throw new PennsylvaniaIncomeClassError(field);
    });

    // PA-40 line 9: "Add only the positive income amounts from Lines 1c, 2, 3, 4, 5, 6, 7, and 8.
    // DO NOT ADD any losses reported on Lines 4, 5, or 6." A net loss in a class counts as zero
    // (61 Pa. Code section 121.13(b)) and never reduces another class (section 121.13(a)).
    const positive = (amount: number) => Math.max(0, amount);
    const totalPAIncome =
      positive(compensationIncome) +
      positive(interestIncome) +
      positive(dividendIncome) +
      positive(netBusinessProfit) +
      positive(netGainFromProperty) +
      positive(rentalRoyaltyIncome) +
      positive(estateTrustIncome) +
      positive(gamblingWinnings);

    return {
      compensationIncome,
      interestIncome,
      dividendIncome,
      netBusinessProfit,
      netGainFromProperty,
      rentalRoyaltyIncome,
      estateTrustIncome,
      gamblingWinnings,
      totalPAIncome,
    };
  }

  private calculateCredits(
    paStateTax: number,
    paResidentCredit: number,
    federalEitc: number,
    paInput: PennsylvaniaSpecificInput,
    taxYear: number,
  ): PACredits {
    const forgivenessPct = this.getTaxForgivenessPct(
      paInput.taxForgivenessEligibilityIncomeDollars,
      paInput.taxForgivenessFilingCategory,
      paInput.taxForgivenessDependentChildren,
      taxYear,
    );
    const paTaxForgiveness = Math.round(
      Math.max(0, paStateTax - paResidentCredit) * forgivenessPct,
    );
    const workingPennsylvaniansTaxCreditPercent =
      getIncomeTaxPolicyValue<number>(
        'pa.working_pennsylvanians_tax_credit.federal_eitc_percent',
        'PA',
        taxYear,
        'percent',
      );
    const workingPennsylvaniansTaxCredit =
      federalEitc > 0
        ? Math.round(
            (federalEitc * workingPennsylvaniansTaxCreditPercent) / 100,
          )
        : 0;
    const totalCredits =
      paResidentCredit +
      paTaxForgiveness +
      workingPennsylvaniansTaxCredit;

    return {
      paResidentCredit,
      paTaxForgiveness,
      workingPennsylvaniansTaxCredit,
      totalCredits,
      forgivenessPct,
      workingPennsylvaniansTaxCreditPercent,
    };
  }

  /**
   * Determine PA Tax Forgiveness percentage (Schedule SP).
   * Source: PA-40 Instructions Table I (72 P.S. § 7304).
   */
  private getTaxForgivenessPct(
    eligibilityIncomeDollars: number | undefined,
    filingCategory: PennsylvaniaSpecificInput['taxForgivenessFilingCategory'],
    dependentChildren: number | undefined,
    taxYear: number,
  ): number {
    const lookup = {
      key: `pa.tax_forgiveness.schedule_sp.${taxYear}`,
      jurisdictionCode: 'PA',
      asOfDate: `${taxYear}-12-31`,
    };
    if (
      eligibilityIncomeDollars === undefined ||
      !Number.isInteger(eligibilityIncomeDollars) ||
      eligibilityIncomeDollars < 0 ||
      filingCategory === undefined ||
      dependentChildren === undefined ||
      !Number.isInteger(dependentChildren) ||
      dependentChildren < 0 ||
      dependentChildren > 9
    ) {
      throw new ManualReviewRequiredError(lookup, 'missing');
    }
    const schedule = getIncomeTaxPolicyValue<{
      unmarriedSeparatedDeceased: number[][];
      married: number[][];
      forgivenessPercentages: number[];
    }>(
      lookup.key,
      'PA',
      taxYear,
      'USD annual eligibility income and decimal forgiveness rates',
    );
    const limits =
      filingCategory === 'married'
        ? schedule.married[dependentChildren]
        : schedule.unmarriedSeparatedDeceased[dependentChildren];
    if (
      !limits ||
      limits.length !== schedule.forgivenessPercentages.length ||
      !limits.every(Number.isFinite) ||
      !schedule.forgivenessPercentages.every(
        (percentage) =>
          Number.isFinite(percentage) && percentage >= 0 && percentage <= 1,
      )
    ) {
      throw new ManualReviewRequiredError(lookup, 'invalid');
    }
    const tierIndex = limits.findIndex(
      (maximumIncome) => eligibilityIncomeDollars <= maximumIncome,
    );
    return tierIndex < 0
      ? 0
      : schedule.forgivenessPercentages[tierIndex]!;
  }

  private addWatermark(): void {
    this.doc.setTextColor(220, 220, 220);
    this.doc.setFontSize(60);
    this.doc.text('DRAFT', this.pageWidth / 2, this.pageHeight / 2, {
      angle: 45,
      align: 'center',
    });
    this.doc.setTextColor(0, 0, 0);
    this.doc.setFontSize(10);
  }

  private drawFormHeader(taxYear: number): void {
    this.doc.setFontSize(16);
    this.doc.setFont('helvetica', 'bold');
    this.doc.text('Form PA-40', this.margin, this.currentY);
    this.currentY += this.lineHeight + 5;

    this.doc.setFontSize(12);
    this.doc.text(
      'Pennsylvania Personal Income Tax Return',
      this.margin,
      this.currentY,
    );
    this.doc.setFont('helvetica', 'normal');
    this.doc.text(
      `${taxYear}`,
      this.pageWidth - this.margin - 40,
      this.currentY,
    );

    this.currentY += this.lineHeight + 5;
    this.doc.setFontSize(9);
    this.doc.setFont('helvetica', 'italic');
    this.doc.text(
      'Commonwealth of Pennsylvania — Department of Revenue',
      this.margin,
      this.currentY,
    );
    this.doc.setFont('helvetica', 'normal');

    this.currentY += this.lineHeight + 8;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 10;
  }

  private drawPersonalInfo(
    info: FormPA40PersonalInfo,
    filingStatus: string,
  ): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Taxpayer Information', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.doc.text(
      `Name: ${info.taxpayerFirstName} ${info.taxpayerLastName}`,
      this.margin + 20,
      this.currentY,
    );
    this.doc.text(
      `SSN: ${maskSsn(info.taxpayerSSN)}`,
      this.pageWidth - this.margin - 150,
      this.currentY,
    );
    this.currentY += this.lineHeight;

    if (info.spouseFirstName && filingStatus === 'married_joint') {
      this.doc.text(
        `Spouse: ${info.spouseFirstName} ${info.spouseLastName}`,
        this.margin + 20,
        this.currentY,
      );
      this.doc.text(
        `SSN: ${maskSsn(info.spouseSSN)}`,
        this.pageWidth - this.margin - 150,
        this.currentY,
      );
      this.currentY += this.lineHeight;
    }

    this.doc.text(
      `Address: ${info.streetAddress}${info.aptNumber ? ` Apt ${info.aptNumber}` : ''}`,
      this.margin + 20,
      this.currentY,
    );
    this.currentY += this.lineHeight;
    this.doc.text(
      `${info.city}, ${info.state} ${info.zipCode}`,
      this.margin + 20,
      this.currentY,
    );
    this.currentY += this.lineHeight;

    if (info.philadelphiaResident) {
      this.doc.setFont('helvetica', 'bold');
      this.doc.text(
        'Philadelphia resident — Wage Tax schedule attached',
        this.margin + 20,
        this.currentY,
      );
      this.doc.setFont('helvetica', 'normal');
      this.currentY += this.lineHeight;
    }
    this.currentY += 8;
  }

  private drawIncomeSection(income: PAIncomeBreakdown): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text(
      'Income — Pennsylvania Classes of Income',
      this.margin,
      this.currentY,
    );
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.drawLine(
      '1a',
      'Compensation (wages, salaries, tips)',
      income.compensationIncome,
    );
    this.drawLine('2', 'Interest income', income.interestIncome);
    this.drawLine('3', 'Dividend income', income.dividendIncome);
    this.drawLine(
      '4',
      'Net profit (loss) from business/profession',
      income.netBusinessProfit,
    );
    this.drawLine(
      '5',
      'Net gain (loss) from sale or disposition of property',
      income.netGainFromProperty,
    );
    this.drawLine(
      '6',
      'Net income (loss) from rents, royalties, patents, copyrights',
      income.rentalRoyaltyIncome,
    );
    this.drawLine(
      '7',
      'Income from estates or trusts',
      income.estateTrustIncome,
    );
    this.drawLine(
      '8',
      'Gambling and lottery winnings',
      income.gamblingWinnings,
    );

    this.currentY += 5;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 8;

    this.doc.setFont('helvetica', 'bold');
    this.drawLine(
      '9',
      'Total PA taxable income (positive amounts on lines 1c–8 only)',
      income.totalPAIncome,
    );
    this.doc.setFont('helvetica', 'normal');
    this.currentY += 10;
  }

  private drawTaxSection(result: PATaxResult): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Tax Computation', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.drawLine(
      '10',
      `Pennsylvania income tax (${(result.paFlatTaxRate * 100).toFixed(2)}% of line 9)`,
      result.paStateTax,
    );
    this.currentY += 10;
  }

  private drawCreditsSection(
    credits: PACredits,
    taxAfterCredits: number,
  ): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Credits', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');

    if (credits.forgivenessPct > 0) {
      this.drawLine(
        '11',
        `Tax Forgiveness Credit — Schedule SP (${(credits.forgivenessPct * 100).toFixed(0)}% forgiveness)`,
        credits.paTaxForgiveness,
      );
    } else {
      this.drawLine('11', 'Tax Forgiveness Credit — Schedule SP', 0);
    }

    this.drawLine(
      '12',
      `Working Pennsylvanians Tax Credit (${credits.workingPennsylvaniansTaxCreditPercent}% of federal EITC)`,
      credits.workingPennsylvaniansTaxCredit,
    );

    this.currentY += 5;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 8;

    this.doc.setFont('helvetica', 'bold');
    this.drawLine(
      '13',
      'Total credits (add lines 11 and 12)',
      credits.totalCredits,
    );
    this.currentY += 5;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 8;
    this.drawLine(
      '14',
      'Tax after credits (line 10 minus line 13)',
      taxAfterCredits,
    );
    this.doc.setFont('helvetica', 'normal');
    this.currentY += 10;
  }

  private drawPaymentsRefundSection(result: PATaxResult): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Payments', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.drawLine(
      '20',
      'Pennsylvania income tax withheld (from W-2, Box 17)',
      result.paWithholding,
    );
    this.drawLine('21', 'Estimated tax payments', result.estimatedPayments);

    this.currentY += 5;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 8;

    this.doc.setFont('helvetica', 'bold');
    this.drawLine(
      '22',
      'Total payments (add lines 20 and 21)',
      result.totalPayments,
    );
    this.currentY += 10;

    if (result.refund >= 0) {
      this.doc.setFont('helvetica', 'bold');
      this.drawLine('28', 'Overpayment (REFUND)', result.refund);
      this.doc.setFont('helvetica', 'normal');
      this.currentY += this.lineHeight;
      this.doc.text('Direct deposit to:', this.margin + 20, this.currentY);
      this.currentY += this.lineHeight;
      this.doc.text(
        'Routing number: ________________',
        this.margin + 40,
        this.currentY,
      );
      this.currentY += this.lineHeight;
      this.doc.text(
        'Account number: ________________',
        this.margin + 40,
        this.currentY,
      );
      this.currentY += this.lineHeight + 5;
    } else {
      this.doc.setFont('helvetica', 'bold');
      this.drawLine(
        '29',
        'Balance due (pay with return)',
        Math.abs(result.refund),
      );
      this.doc.setFont('helvetica', 'normal');
      this.currentY += this.lineHeight + 5;
    }
  }

  private drawSignatureSection(_options: FormPA40Options): void {
    this.currentY += 10;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 15;

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Declaration', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(8);
    this.doc.text(
      'I declare, under penalties prescribed by law, that I have examined this return,',
      this.margin,
      this.currentY,
    );
    this.currentY += 10;
    this.doc.text(
      'including all accompanying schedules and statements, and that the facts stated',
      this.margin,
      this.currentY,
    );
    this.currentY += 10;
    this.doc.text(
      'herein are true, correct, and complete.',
      this.margin,
      this.currentY,
    );
    this.currentY += 15;

    this.doc.setFontSize(10);
    this.doc.text(
      'Your signature: _________________________________',
      this.margin,
      this.currentY,
    );
    this.doc.text(
      'Date: ______________',
      this.pageWidth - this.margin - 150,
      this.currentY,
    );
    this.currentY += this.lineHeight + 5;

    this.doc.text(
      "Spouse's signature (if filing jointly): _________________________",
      this.margin,
      this.currentY,
    );
    this.doc.text(
      'Date: ______________',
      this.pageWidth - this.margin - 150,
      this.currentY,
    );
    this.currentY += this.lineHeight + 10;
  }

  private drawPreparerInfo(options: FormPA40Options): void {
    this.currentY += 5;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 15;

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Paid Preparer Use Only', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.doc.text(
      `Preparer's name: ${options.preparerName}`,
      this.margin,
      this.currentY,
    );
    this.currentY += this.lineHeight;

    if (options.preparerPTIN) {
      this.doc.text(
        `PTIN: ${options.preparerPTIN}`,
        this.margin,
        this.currentY,
      );
      this.currentY += this.lineHeight;
    }

    if (options.preparationDate) {
      this.doc.text(
        `Date: ${options.preparationDate.toLocaleDateString()}`,
        this.margin,
        this.currentY,
      );
      this.currentY += this.lineHeight;
    }

    this.doc.setFontSize(8);
    this.doc.text(
      'Prepared through Pennsylvania VITA Tax Assistance Program',
      this.margin,
      this.currentY,
    );
  }

  /**
   * Add Philadelphia Wage Tax supplemental schedule to the PDF.
   *
   * The Sterling Act (53 P.S. § 15971) permits Philadelphia to levy a wage tax
   * on resident and non-resident earners.  VITA preparers must compute both the
   * PA-40 state liability AND the city wage tax reconciliation in a single session
   * for Philadelphia filers.
   *
   * Rate sources: City of Philadelphia Department of Revenue, FY2024/2025 rates:
   *   Residents:     3.75%
   *   Non-residents: 3.44%
   */
  private addPhillyWageTaxSchedule(
    phillyResult: PhillyWageTaxResult,
    personalInfo: FormPA40PersonalInfo,
    taxYear: number,
  ): void {
    this.doc.addPage();
    this.currentY = this.margin;

    if (this.doc) {
      this.doc.setTextColor(220, 220, 220);
      this.doc.setFontSize(60);
      this.doc.text('DRAFT', this.pageWidth / 2, this.pageHeight / 2, {
        angle: 45,
        align: 'center',
      });
      this.doc.setTextColor(0, 0, 0);
      this.doc.setFontSize(10);
    }

    this.doc.setFontSize(14);
    this.doc.setFont('helvetica', 'bold');
    this.doc.text('Philadelphia Wage Tax Schedule', this.margin, this.currentY);
    this.currentY += this.lineHeight + 5;

    this.doc.setFontSize(10);
    this.doc.text(
      'City of Philadelphia — Department of Revenue',
      this.margin,
      this.currentY,
    );
    this.doc.setFont('helvetica', 'normal');
    this.doc.text(
      `Tax Year ${taxYear}`,
      this.pageWidth - this.margin - 70,
      this.currentY,
    );
    this.currentY += this.lineHeight + 3;

    this.doc.setFontSize(9);
    this.doc.setFont('helvetica', 'italic');
    this.doc.text(
      'Authority: Sterling Act, 53 P.S. § 15971 | Required for Philadelphia residents and non-residents earning wages in Philadelphia.',
      this.margin,
      this.currentY,
    );
    this.doc.setFont('helvetica', 'normal');
    this.currentY += this.lineHeight + 8;

    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 10;

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Filer Information', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.doc.text(
      `Name: ${personalInfo.taxpayerFirstName} ${personalInfo.taxpayerLastName}`,
      this.margin + 20,
      this.currentY,
    );
    this.doc.text(
      `SSN: ${maskSsn(personalInfo.taxpayerSSN)}`,
      this.pageWidth - this.margin - 150,
      this.currentY,
    );
    this.currentY += this.lineHeight;

    const residentLabel = phillyResult.isResident
      ? 'Philadelphia Resident'
      : 'Non-Resident (Philadelphia wages)';
    this.doc.text(`Status: ${residentLabel}`, this.margin + 20, this.currentY);
    this.currentY += this.lineHeight + 10;

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(10);
    this.doc.text('Wage Tax Computation', this.margin, this.currentY);
    this.currentY += this.lineHeight;

    this.doc.setFont('helvetica', 'normal');
    this.drawLine(
      'W-1',
      'Wages subject to Philadelphia Wage Tax',
      phillyResult.taxableWages,
    );
    this.drawLine(
      'W-2',
      `Philadelphia Wage Tax rate (${(phillyResult.rate * 100).toFixed(2)}%)`,
      phillyResult.rate * 100,
    );
    this.drawLine(
      'W-3',
      'Gross Philadelphia Wage Tax liability',
      phillyResult.grossWageTaxLiability,
    );
    this.drawLine(
      'W-4',
      'Wage Tax withheld by employer',
      phillyResult.wageTaxWithheld,
    );

    this.currentY += 5;
    this.doc.line(
      this.margin,
      this.currentY,
      this.pageWidth - this.margin,
      this.currentY,
    );
    this.currentY += 8;

    this.doc.setFont('helvetica', 'bold');
    if (phillyResult.balanceDueOrRefund >= 0) {
      this.drawLine(
        'W-5',
        'Overpayment / Refund',
        phillyResult.balanceDueOrRefund,
      );
    } else {
      this.drawLine(
        'W-5',
        'Balance Due',
        Math.abs(phillyResult.balanceDueOrRefund),
      );
    }
    this.doc.setFont('helvetica', 'normal');
    this.currentY += 15;

    this.doc.setFontSize(9);
    this.doc.setFont('helvetica', 'italic');
    this.doc.text(
      'Note: Philadelphia Wage Tax is separate from PA-40. File the annual reconciliation with the',
      this.margin,
      this.currentY,
    );
    this.currentY += 11;
    this.doc.text(
      'City of Philadelphia Department of Revenue. This schedule is for VITA navigator review only.',
      this.margin,
      this.currentY,
    );
    this.doc.setFont('helvetica', 'normal');
  }

  private drawLine(
    lineNumber: string,
    description: string,
    amount: number,
  ): void {
    const amountStr =
      amount >= 0
        ? `$${amount.toFixed(2)}`
        : `($${Math.abs(amount).toFixed(2)})`;
    this.doc.text(`${lineNumber}.`, this.margin + 10, this.currentY);
    this.doc.text(description, this.margin + 40, this.currentY);
    this.doc.text(
      amountStr,
      this.pageWidth - this.margin - 100,
      this.currentY,
      { align: 'right' },
    );
    this.currentY += this.lineHeight;
  }
}
