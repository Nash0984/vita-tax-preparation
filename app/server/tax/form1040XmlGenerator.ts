import { Builder } from 'xml2js';
import { form1040WholeDollars } from './form1040WholeDollars';
import type { Form1040PersonalInfo } from './form1040Generator';
import type {
  TaxCalculationResult,
  TaxHouseholdInput,
} from './policyEngineTaxCalculation';

/**
 * IRS Form 1040 XML Generator (MeF Format)
 *
 * Generates the development Form 1040 return document; it is not a complete
 * MeF submission package or evidence of conformance with an IRS release.
 *
 * Features:
 * - Maps Form 1040 line items to XML elements
 * - Validates required fields (SSN, names, addresses)
 * - Supports all filing statuses and dependents
 * - Includes income, deductions, credits, and refund/owed amounts
 *
 * IMPORTANT NOTES:
 * - This generates the XML structure only
 * - Actual IRS e-file submission requires:
 *   1. EFIN (Electronic Filing Identification Number) from IRS
 *   2. MeF production API credentials
 *   3. Digital signature/authentication
 *   4. IRS-approved transmission software
 * - This XML is for testing/development purposes
 * - For production e-filing, partner with IRS-authorized e-file providers
 *
 * IRS MeF Resources:
 * - MeF Schema: https://www.irs.gov/e-file-providers/modernized-e-file-mef-schema-and-business-rules
 * - EFIN Application: https://www.irs.gov/tax-professionals/e-file-application
 */

export interface Form1040XmlOptions {
  taxYear: number;
  originatorEfin?: string;
  preparerName?: string;
  preparerPTIN?: string;
  preparerEIN?: string;
  softwareId?: string;
  softwareVersion?: string;
  /** IRS header inputs are distinct from the application's review signature. */
  mef2025?: {
    returnVersion: '2025v5.3' | '2025v5.4' | '2025v5.6' | '2025v5.7';
    primaryNameControl: string;
    spouseNameControl?: string;
    onlineSelfSelect: {
      primaryBirthDate: string;
      primarySignaturePin: string;
      primarySignatureDate: string;
      primaryPriorYearAgiCents?: number;
    };
  };
}

/**
 * IRS MeF Form 1040 series schema version for each tax year: the latest
 * version with a production date on IRS "Tax year 2025 Modernized e-File
 * schema and business rules for individual tax returns and extensions"
 * (2025v5.3, production 2026-06-21) and the TY2024 v5.3 release memo
 * (Sept. 25, 2025), read 2026-10-23. A year without an entry is refused.
 */
const MEF_1040_SCHEMA_VERSION_BY_TAX_YEAR: Readonly<Record<number, string>> = {
  2024: '2024v5.3',
  2025: '2025v5.3',
};

/** MeF BankAccountTypeCd: 1 checking, 2 savings. */
const MEF_BANK_ACCOUNT_TYPE_CODES = { checking: '1', savings: '2' } as const;

// Nine digits whose first two are 01-12 or 21-32 (2025 Form 1040
// instructions, line 35b). Matches "011000015"; rejects "131000015" and
// "01100001".
// https://regex101.com/?flavor=javascript&regex=%5E%280%5B1-9%5D%7C1%5B0-2%5D%7C2%5B1-9%5D%7C3%5B0-2%5D%29%5Cd%7B7%7D%24&flags=gm&testString=011000015%0A131000015%0A01100001
const ROUTING_NUMBER_PATTERN = /^(0[1-9]|1[0-2]|2[1-9]|3[0-2])\d{7}$/;

// One to 17 letters or digits (2025 Form 1040 instructions, line 35d).
// Matches "12345ABC"; rejects "1234-5678" and an 18-character value.
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9%5D%7B1%2C17%7D%24&flags=gm&testString=12345ABC%0A1234-5678%0A123456789012345678
const ACCOUNT_NUMBER_PATTERN = /^[A-Za-z0-9]{1,17}$/;

/** ABA routing number check digit: weights 3, 7, 1 repeated, sum divisible by 10. */
const ROUTING_CHECK_WEIGHTS = [3, 7, 1, 3, 7, 1, 3, 7, 1] as const;

function hasValidRoutingCheckDigit(routingNumber: string): boolean {
  const weightedSum = ROUTING_CHECK_WEIGHTS.reduce(
    (sum, weight, index) => sum + weight * Number(routingNumber[index]),
    0,
  );
  return weightedSum % 10 === 0;
}

export interface ValidationError {
  field: string;
  message: string;
}

export class Form1040XmlGenerator {
  private xmlBuilder: Builder;

  constructor() {
    this.xmlBuilder = new Builder({
      xmldec: { version: '1.0', encoding: 'UTF-8' },
      renderOpts: { pretty: true, indent: '  ' },
    });
  }

  /**
   * Generate Form 1040 XML in IRS MeF format
   */
  async generateForm1040XML(
    personalInfo: Form1040PersonalInfo,
    taxInput: TaxHouseholdInput,
    taxResult: TaxCalculationResult,
    options: Form1040XmlOptions,
  ): Promise<string> {
    // Validate required fields
    const errors = this.validateRequiredFields(
      personalInfo,
      taxInput,
      taxResult,
    );
    if (errors.length > 0) {
      throw new Error(
        `Validation failed: ${errors.map((e) => `${e.field}: ${e.message}`).join(', ')}`,
      );
    }
    if (options.mef2025 && (
      options.taxYear !== 2025 || !/^\d{8}$/.test(options.softwareId ?? '') ||
      !/^\d{6}$/.test(options.originatorEfin ?? '')
    )) {
      throw new Error('The TY2025 MeF header requires the software ID and originator EFIN.');
    }

    const hasForm8888 =
      taxResult.refund > 0 &&
      Boolean(personalInfo.form8888Allocations && personalInfo.form8888Allocations.length >= 2);
    const returnDataNode: Record<string, unknown> = {
      ...(options.taxYear === 2025 && { $: { documentCnt: hasForm8888 ? 2 : 1 } }),
      IRS1040: this.buildIRS1040(
        personalInfo,
        taxInput,
        taxResult,
        options,
      ),
      ...(hasForm8888 ? { IRS8888: this.buildIRS8888(personalInfo) } : {}),
    };

    // Build MeF XML structure
    const returnData = {
      Return: {
        $: {
          xmlns: 'http://www.irs.gov/efile',
          'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
          returnVersion: options.mef2025?.returnVersion ?? this.mefSchemaVersion(options.taxYear),
        },
        ReturnHeader: this.buildReturnHeader(
          personalInfo,
          taxInput,
          options,
        ),
        ReturnData: returnDataNode,
      },
    };

    return this.xmlBuilder.buildObject(returnData);
  }

  /**
   * Validate required fields for IRS e-file
   */
  private validateRequiredFields(
    personalInfo: Form1040PersonalInfo,
    taxInput: TaxHouseholdInput,
    taxResult: TaxCalculationResult,
  ): ValidationError[] {
    const errors: ValidationError[] = [];

    // Taxpayer validation
    if (!personalInfo.taxpayerFirstName?.trim()) {
      errors.push({
        field: 'taxpayerFirstName',
        message: 'Taxpayer first name is required',
      });
    }
    if (!personalInfo.taxpayerLastName?.trim()) {
      errors.push({
        field: 'taxpayerLastName',
        message: 'Taxpayer last name is required',
      });
    }
    if (!this.isValidSSN(personalInfo.taxpayerSSN)) {
      errors.push({
        field: 'taxpayerSSN',
        message: 'Valid taxpayer SSN is required (format: XXX-XX-XXXX)',
      });
    }

    // Spouse validation (if married filing jointly)
    if (taxInput.filingStatus === 'married_joint') {
      if (!personalInfo.spouseFirstName?.trim()) {
        errors.push({
          field: 'spouseFirstName',
          message: 'Spouse first name is required for married filing jointly',
        });
      }
      if (!personalInfo.spouseLastName?.trim()) {
        errors.push({
          field: 'spouseLastName',
          message: 'Spouse last name is required for married filing jointly',
        });
      }
      if (!this.isValidSSN(personalInfo.spouseSSN)) {
        errors.push({
          field: 'spouseSSN',
          message: 'Valid spouse SSN is required for married filing jointly',
        });
      }
    }

    // Address validation
    if (!personalInfo.streetAddress?.trim()) {
      errors.push({
        field: 'streetAddress',
        message: 'Street address is required',
      });
    }
    if (!personalInfo.city?.trim()) {
      errors.push({ field: 'city', message: 'City is required' });
    }
    if (!personalInfo.state?.trim()) {
      errors.push({ field: 'state', message: 'State is required' });
    }
    if (!this.isValidZipCode(personalInfo.zipCode)) {
      errors.push({
        field: 'zipCode',
        message: 'Valid ZIP code is required (format: XXXXX or XXXXX-XXXX)',
      });
    }

    // Dependent validation
    if (personalInfo.dependents) {
      personalInfo.dependents.forEach((dep, idx) => {
        if (!dep.firstName?.trim()) {
          errors.push({
            field: `dependents[${idx}].firstName`,
            message: 'Dependent first name is required',
          });
        }
        if (!dep.lastName?.trim()) {
          errors.push({
            field: `dependents[${idx}].lastName`,
            message: 'Dependent last name is required',
          });
        }
        if (!this.isValidSSN(dep.ssn)) {
          errors.push({
            field: `dependents[${idx}].ssn`,
            message: 'Valid dependent SSN is required',
          });
        }
      });
    }

    errors.push(...this.validateDirectDeposit(personalInfo));
    errors.push(...this.validateForm8888(personalInfo, taxResult));

    return errors;
  }

  /**
   * Build ReturnHeader section
   */
  private buildReturnHeader(
    personalInfo: Form1040PersonalInfo,
    taxInput: TaxHouseholdInput,
    options: Form1040XmlOptions,
  ): any {
    const taxYear = options.taxYear;

    if (taxYear === 2025) {
      const mef = options.mef2025;
      const signature = mef?.onlineSelfSelect;
      const joint = taxInput.filingStatus === 'married_joint';
      const name = `${personalInfo.taxpayerFirstName} ${personalInfo.taxpayerLastName}`;
      return {
        $: { binaryAttachmentCnt: 0 },
        ReturnTs: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        TaxYr: taxYear,
        TaxPeriodBeginDt: `${taxYear}-01-01`,
        TaxPeriodEndDt: `${taxYear}-12-31`,
        ...(/^\d{8}$/.test(options.softwareId ?? '') && { SoftwareId: options.softwareId }),
        ...(options.softwareVersion && { SoftwareVersionNum: options.softwareVersion }),
        ...(options.originatorEfin && {
          OriginatorGrp: { EFIN: options.originatorEfin, OriginatorTypeCd: 'OnlineFiler' },
        }),
        ...(signature && {
          SelfSelectPINGrp: {
            PrimaryBirthDt: signature.primaryBirthDate,
            ...(signature.primaryPriorYearAgiCents !== undefined && {
              PrimaryPriorYearAGIAmt: this.formatAmount(signature.primaryPriorYearAgiCents),
            }),
          },
          PINTypeCd: 'Self-Select On-Line',
          JuratDisclosureCd: 'Online Self Select PIN',
          PrimaryPINEnteredByCd: 'Taxpayer',
          PrimarySignaturePIN: signature.primarySignaturePin,
          PrimarySignatureDt: signature.primarySignatureDate,
        }),
        ReturnTypeCd: '1040',
        Filer: {
          PrimarySSN: this.formatSSNForXML(personalInfo.taxpayerSSN),
          ...(joint && personalInfo.spouseSSN && { SpouseSSN: this.formatSSNForXML(personalInfo.spouseSSN) }),
          NameLine1Txt: joint ? `${name} & ${personalInfo.spouseFirstName} ${personalInfo.spouseLastName}` : name,
          ...(mef && { PrimaryNameControlTxt: mef.primaryNameControl }),
          ...(joint && mef?.spouseNameControl && { SpouseNameControlTxt: mef.spouseNameControl }),
          USAddress: {
            AddressLine1Txt: personalInfo.streetAddress,
            ...(personalInfo.aptNumber && { AddressLine2Txt: `Apt ${personalInfo.aptNumber}` }),
            CityNm: personalInfo.city,
            StateAbbreviationCd: personalInfo.state,
            ZIPCd: personalInfo.zipCode.replace('-', ''),
          },
        },
        ...(options.preparerName && {
          PaidPreparerInformationGrp: {
            ...(options.preparerPTIN && { PTIN: options.preparerPTIN }),
            ...(options.preparerEIN && { PreparerFirmEIN: options.preparerEIN }),
            PreparerPersonNm: options.preparerName,
          },
        }),
      };
    }

    const header: any = {
      ReturnTs: new Date().toISOString(),
      TaxYr: taxYear,
      TaxPeriodBeginDt: `${taxYear}-01-01`,
      TaxPeriodEndDt: `${taxYear}-12-31`,
      ReturnTypeCd: '1040',
      ...(options.originatorEfin && { OriginatorGrp: { EFIN: options.originatorEfin } }),
      Filer: {
        PrimarySSN: this.formatSSNForXML(personalInfo.taxpayerSSN),
        JurisdictionCd: 'US',
        Name: {
          NameLine1: `${personalInfo.taxpayerFirstName} ${personalInfo.taxpayerLastName}`,
        },
        USAddress: {
          AddressLine1: personalInfo.streetAddress,
          ...(personalInfo.aptNumber && {
            AddressLine2: `Apt ${personalInfo.aptNumber}`,
          }),
          City: personalInfo.city,
          State: personalInfo.state,
          ZIPCode: personalInfo.zipCode,
        },
      },
    };

    // Add spouse if married filing jointly
    if (taxInput.filingStatus === 'married_joint' && personalInfo.spouseSSN) {
      header.Filer.SpouseSSN = this.formatSSNForXML(personalInfo.spouseSSN);
      header.Filer.Name.NameLine1 += ` & ${personalInfo.spouseFirstName} ${personalInfo.spouseLastName}`;
    }

    // Add preparer information if available
    if (options.preparerName) {
      header.Preparer = {
        PreparerPersonName: options.preparerName,
        ...(options.preparerPTIN && { PTIN: options.preparerPTIN }),
        ...(options.preparerEIN && { PreparerFirmEIN: options.preparerEIN }),
      };
    }

    // Add software information
    if (options.softwareId) {
      header.SoftwareId = options.softwareId;
      header.SoftwareVersion = options.softwareVersion || '1.0';
    }

    return header;
  }

  /**
   * Build IRS1040 section with all form lines
   */
  private buildIRS1040(
    personalInfo: Form1040PersonalInfo,
    taxInput: TaxHouseholdInput,
    taxResult: TaxCalculationResult,
    options: Form1040XmlOptions,
  ): any {
    const form1040: any = {
      ...(options.taxYear === 2025
        ? {
            $: { documentId: 'IRS1040' },
            ...(personalInfo.taxpayerPresidentialFund && { PECFPrimaryInd: 'X' }),
            ...(personalInfo.spousePresidentialFund && { PECFSpouseInd: 'X' }),
            IndividualReturnFilingStatusCd: this.mapFilingStatusToXML(taxInput.filingStatus),
            VirtualCurAcquiredDurTYInd: personalInfo.virtualCurrency,
          }
        : {
            FilingStatus: this.mapFilingStatusToXML(taxInput.filingStatus),
            VirtualCurrencyInd: personalInfo.virtualCurrency ? 'X' : '',
            ...(personalInfo.taxpayerPresidentialFund !== undefined && {
              PrimaryClaimAsDependentInd: personalInfo.taxpayerPresidentialFund ? 'X' : '',
            }),
            ...(personalInfo.spousePresidentialFund !== undefined && {
              SpouseClaimAsDependentInd: personalInfo.spousePresidentialFund ? 'X' : '',
            }),
          }),

      ...(options.taxYear !== 2025 && {
        TaxpayerName: { FirstName: personalInfo.taxpayerFirstName, LastName: personalInfo.taxpayerLastName },
        TaxpayerSSN: this.formatSSNForXML(personalInfo.taxpayerSSN),
      }),
    };

    // Add spouse if applicable
    if (options.taxYear !== 2025 && taxInput.filingStatus === 'married_joint' && personalInfo.spouseSSN) {
      form1040.SpouseName = {
        FirstName: personalInfo.spouseFirstName,
        LastName: personalInfo.spouseLastName,
      };
      form1040.SpouseSSN = this.formatSSNForXML(personalInfo.spouseSSN);
    }

    // Add dependents
    if (personalInfo.dependents && personalInfo.dependents.length > 0) {
      form1040.DependentInformation = personalInfo.dependents.map((dep) => ({
        DependentName: {
          FirstName: dep.firstName,
          LastName: dep.lastName,
        },
        DependentSSN: this.formatSSNForXML(dep.ssn),
        DependentRelationship: dep.relationship,
        EligibleForChildTaxCreditInd: dep.childTaxCredit ? 'X' : '',
        EligibleForODCInd: dep.otherDepCredit ? 'X' : '',
      }));
    }

    // Income Section (Lines 1-9)
    const wages =
      (taxInput.w2Income?.taxpayerWages || 0) +
      (taxInput.w2Income?.spouseWages || 0);
    if (wages > 0) {
      form1040.WagesSalariesAndTipsAmt = this.formatAmount(wages);
    }

    if (taxInput.interestIncome) {
      form1040.TaxExemptInterestAmt = 0;
      form1040.TaxableInterestAmt = this.formatAmount(taxInput.interestIncome);
    }

    if (taxInput.dividendIncome) {
      form1040.QualifiedDividendsAmt = this.formatAmount(
        taxInput.dividendIncome,
      );
      form1040.OrdinaryDividendsAmt = this.formatAmount(
        taxInput.dividendIncome,
      );
    }

    if (taxInput.iraDistributions) {
      form1040.IRADistributionsAmt = this.formatAmount(
        taxInput.iraDistributions.total,
      );
      form1040.TaxableIRADistributionsAmt = this.formatAmount(
        taxInput.iraDistributions.taxable,
      );
    }

    if (taxInput.pensionDistributions) {
      form1040.PensionsAnnuitiesAmt = this.formatAmount(
        taxInput.pensionDistributions.total,
      );
      form1040.TaxablePensionsAnnuitiesAmt = this.formatAmount(
        taxInput.pensionDistributions.taxable,
      );
    }

    if (taxInput.socialSecurityBenefits) {
      form1040.SocialSecurityBenefitsAmt = this.formatAmount(
        taxInput.socialSecurityBenefits,
      );
      form1040.TaxableSocialSecurityAmt = this.formatAmount(
        taxResult.taxableSocialSecurity,
      );
    }

    if (taxInput.capitalGains) {
      form1040.CapitalGainLossAmt = this.formatAmount(taxInput.capitalGains);
    }

    const otherIncome =
      (taxInput.unemploymentCompensation || 0) +
      (taxInput.selfEmploymentIncome?.gross || 0) -
      (taxInput.selfEmploymentIncome?.expenses || 0);
    if (otherIncome !== 0) {
      form1040.TotalAdditionalIncomeAmt = this.formatAmount(otherIncome);
    }

    // Line 9: Total Income
    form1040.TotalIncomeAmt = this.formatAmount(taxResult.totalIncome);

    // AGI Section (Lines 10-11)
    const adjustments = taxResult.totalIncome - taxResult.adjustedGrossIncome;
    if (adjustments > 0) {
      form1040.AdjustmentsToIncomeAmt = this.formatAmount(adjustments);
    }
    form1040.AdjustedGrossIncomeAmt = this.formatAmount(
      taxResult.adjustedGrossIncome,
    );

    // Deductions (Lines 12-15)
    if (taxResult.deductionBreakdown.usedStandardDeduction) {
      form1040.TotalItemizedOrStandardDedAmt = this.formatAmount(
        taxResult.deductionBreakdown.standardDeduction,
      );
      if (options.taxYear !== 2025) form1040.StandardDeductionInd = 'X';
    } else {
      form1040.TotalItemizedOrStandardDedAmt = this.formatAmount(
        taxResult.deductionBreakdown.itemizedDeduction,
      );
      if (options.taxYear !== 2025) form1040.ItemizedDeductionInd = 'X';
    }

    form1040.QualifiedBusinessIncomeDedAmt = 0;
    form1040.TotalDeductionsAmt = this.formatAmount(taxResult.deduction);
    form1040.TaxableIncomeAmt = this.formatAmount(taxResult.taxableIncome);

    // Tax and Credits (Lines 16-24)
    form1040.TaxAmt = this.formatAmount(taxResult.incomeTax);

    // Schedule 2: Additional taxes (if any)
    if (options.taxYear !== 2025) form1040.Schedule2TaxAmt = 0;

    // Add total of lines 16-23 (tax before credits)
    form1040[options.taxYear === 2025 ? 'TotalTaxBeforeCrAndOthTaxesAmt' : 'TotalTaxBeforeCreditsAmt'] =
      this.formatAmount(taxResult.incomeTax);

    // Credits (Line 19)
    if (taxResult.childTaxCredit > 0) {
      form1040.ChildTaxCreditAmt = this.formatAmount(taxResult.childTaxCredit);
    }

    if (taxResult.educationCredits > 0) {
      form1040.EducationCreditAmt = this.formatAmount(
        taxResult.educationCredits,
      );
    }

    if (taxResult.childDependentCareCredit > 0) {
      form1040.ChildDepCareCreditAmt = this.formatAmount(
        taxResult.childDependentCareCredit,
      );
    }

    // Schedule 3: Additional credits (refundable)
    const schedule3Credits: any = {};

    if (taxResult.eitc > 0) {
      schedule3Credits.EarnedIncomeCreditAmt = this.formatAmount(
        taxResult.eitc,
      );
    }

    if (taxResult.additionalChildTaxCredit > 0) {
      schedule3Credits.AdditionalChildTaxCreditAmt = this.formatAmount(
        taxResult.additionalChildTaxCredit,
      );
    }

    if (taxResult.premiumTaxCredit > 0) {
      schedule3Credits.PremiumTaxCreditAmt = this.formatAmount(
        taxResult.premiumTaxCredit,
      );
    }

    if (Object.keys(schedule3Credits).length > 0) {
      form1040.Schedule3 = schedule3Credits;
    }

    // Total credits and tax after credits
    form1040.TotalCreditsAmt = this.formatAmount(taxResult.totalCredits);
    form1040.TotalTaxAmt = this.formatAmount(taxResult.totalTax);

    // Payments (Lines 25-33)
    if (taxInput.w2Income?.federalWithholding) {
      form1040.WithholdingTaxAmt = this.formatAmount(
        taxInput.w2Income.federalWithholding,
      );
    }

    if (taxResult.estimatedTaxPayments > 0) {
      form1040.EstimatedTaxPaymentsAmt = this.formatAmount(
        taxResult.estimatedTaxPayments,
      );
    }

    // EITC is included in refundable credits (Schedule 3)

    // Total payments
    const totalPayments =
      taxResult.federalWithholding +
      taxResult.estimatedTaxPayments +
      taxResult.creditBreakdown.refundableCredits;
    form1040.TotalPaymentsAmt = this.formatAmount(totalPayments);

    // Refund or Amount Owed (Lines 34-37)
    if (taxResult.refund > 0) {
      form1040.RefundAmt = this.formatAmount(taxResult.refund);
      // Lines 35b-35d only from the taxpayer's own account; validation has
      // checked that all three are present and well formed. Without them the
      // refund is issued by check. Never write placeholder numbers.
      if (
        !personalInfo.form8888Allocations?.length &&
        personalInfo.refundRoutingNumber &&
        personalInfo.refundAccountType &&
        personalInfo.refundAccountNumber
      ) {
        form1040.RoutingTransitNum = personalInfo.refundRoutingNumber;
        form1040.BankAccountTypeCd =
          MEF_BANK_ACCOUNT_TYPE_CODES[personalInfo.refundAccountType];
        form1040.DepositorAccountNum = personalInfo.refundAccountNumber;
      }
    } else if (taxResult.refund < 0) {
      form1040[options.taxYear === 2025 ? 'OwedAmt' : 'AmountOwedAmt'] =
        this.formatAmount(Math.abs(taxResult.refund));
    }

    // The TY2025 filing schema does not have these fields. Consumers can
    // still read both rates from the shared tax result.
    if (options.taxYear !== 2025) {
      form1040.MarginalTaxRate = taxResult.marginalTaxRate.toFixed(4);
      form1040.EffectiveTaxRate = taxResult.effectiveTaxRate.toFixed(4);
    } else {
      form1040.RefundProductCd = 'NO FINANCIAL PRODUCT';
    }

    return form1040;
  }

  private buildIRS8888(personalInfo: Form1040PersonalInfo): Record<string, unknown> {
    const allocations = personalInfo.form8888Allocations ?? [];
    const total = allocations.reduce((sum, a) => sum + this.formatAmount(a.amountCents), 0);
    return {
      DirectDepositInfoGrp: allocations.map((alloc) => ({
        DirectDepositAmt: this.formatAmount(alloc.amountCents),
        RoutingTransitNum: alloc.routingNumber,
        BankAccountTypeCd: MEF_BANK_ACCOUNT_TYPE_CODES[alloc.accountType],
        DepositorAccountNum: alloc.accountNumber,
      })),
      TotalAllocationAmt: total,
    };
  }

  /**
   * MeF schema version for the tax year; a year without a known production
   * schema is refused instead of being labeled with a made-up version.
   */
  private mefSchemaVersion(taxYear: number): string {
    const version = MEF_1040_SCHEMA_VERSION_BY_TAX_YEAR[taxYear];
    if (!version) {
      throw new Error(
        `No IRS MeF Form 1040 schema version is recorded for tax year ${taxYear}.`,
      );
    }
    return version;
  }

  /**
   * Form 1040 lines 35b-35d are all present or all absent: IRS MeF business
   * rules require RoutingTransitNum, BankAccountTypeCd and DepositorAccountNum
   * together (published example: F1040EZ-010-01, TY2014 business rules; the
   * TY2025 rules are only in the e-Services Secure Object Repository).
   */
  private validateDirectDeposit(
    personalInfo: Form1040PersonalInfo,
  ): ValidationError[] {
    const { refundRoutingNumber, refundAccountType, refundAccountNumber } =
      personalInfo;
    const provided = [
      refundRoutingNumber,
      refundAccountType,
      refundAccountNumber,
    ].filter((value) => value !== undefined && value !== '');
    if (!provided.length) {
      return [];
    }
    const errors: ValidationError[] = [];
    if (provided.length !== 3) {
      errors.push({
        field: 'refundRoutingNumber',
        message:
          'Enter the routing number, account type and account number together, or leave all three empty.',
      });
      return errors;
    }
    if (
      !ROUTING_NUMBER_PATTERN.test(refundRoutingNumber ?? '') ||
      !hasValidRoutingCheckDigit(refundRoutingNumber ?? '')
    ) {
      errors.push({
        field: 'refundRoutingNumber',
        message:
          'Enter the 9-digit routing number from the bank. It starts with 01-12 or 21-32.',
      });
    }
    if (
      refundAccountType === undefined ||
      !Object.hasOwn(MEF_BANK_ACCOUNT_TYPE_CODES, refundAccountType)
    ) {
      errors.push({
        field: 'refundAccountType',
        message: 'Choose checking or savings.',
      });
    }
    if (!ACCOUNT_NUMBER_PATTERN.test(refundAccountNumber ?? '')) {
      errors.push({
        field: 'refundAccountNumber',
        message: 'Enter the account number: up to 17 letters and numbers.',
      });
    }
    return errors;
  }

  private validateForm8888(
    personalInfo: Form1040PersonalInfo,
    taxResult: TaxCalculationResult,
  ): ValidationError[] {
    const allocations = personalInfo.form8888Allocations;
    if (!allocations || allocations.length === 0) return [];
    const errors: ValidationError[] = [];
    if (
      personalInfo.refundRoutingNumber ||
      personalInfo.refundAccountNumber
    ) {
      errors.push({
        field: 'form8888Allocations',
        message: 'Use either single direct deposit or Form 8888 split refund, not both.',
      });
      return errors;
    }
    if (taxResult.refund <= 0) {
      errors.push({
        field: 'form8888Allocations',
        message: 'Form 8888 split refund applies only when there is a refund.',
      });
      return errors;
    }
    if (allocations.length < 2 || allocations.length > 3) {
      errors.push({
        field: 'form8888Allocations',
        message: 'Form 8888 requires 2 or 3 bank accounts.',
      });
    }
    let allocatedDollars = 0;
    allocations.forEach((alloc, idx) => {
      if (
        !ROUTING_NUMBER_PATTERN.test(alloc.routingNumber) ||
        !hasValidRoutingCheckDigit(alloc.routingNumber)
      ) {
        errors.push({
          field: `form8888Allocations[${idx}].routingNumber`,
          message: 'Enter a valid 9-digit routing number.',
        });
      }
      if (!Object.hasOwn(MEF_BANK_ACCOUNT_TYPE_CODES, alloc.accountType)) {
        errors.push({
          field: `form8888Allocations[${idx}].accountType`,
          message: 'Choose checking or savings.',
        });
      }
      if (!ACCOUNT_NUMBER_PATTERN.test(alloc.accountNumber)) {
        errors.push({
          field: `form8888Allocations[${idx}].accountNumber`,
          message: 'Enter 1 to 17 letters or digits.',
        });
      }
      const amtDollars = this.formatAmount(alloc.amountCents);
      if (!Number.isSafeInteger(amtDollars) || amtDollars <= 0) {
        errors.push({
          field: `form8888Allocations[${idx}].amountCents`,
          message: 'Enter a positive refund amount.',
        });
      } else {
        allocatedDollars += amtDollars;
      }
    });
    const refundDollars = this.formatAmount(taxResult.refund);
    if (errors.length === 0 && allocatedDollars !== refundDollars) {
      errors.push({
        field: 'form8888Allocations',
        message: `Form 8888 amounts ($${allocatedDollars}) must equal the refund ($${refundDollars}).`,
      });
    }
    return errors;
  }

  /**
   * Map filing status to IRS MeF enum format
   * 1 = Single
   * 2 = Married Filing Jointly
   * 3 = Married Filing Separately
   * 4 = Head of Household
   * 5 = Qualifying Widow(er)
   */
  private mapFilingStatusToXML(
    status: TaxHouseholdInput['filingStatus'],
  ): string {
    const mapping: Record<string, string> = {
      single: '1',
      married_joint: '2',
      married_separate: '3',
      head_of_household: '4',
      qualifying_widow: '5',
    };

    return mapping[status] || '1';
  }

  /**
   * Format SSN for XML (remove dashes)
   */
  private formatSSNForXML(ssn: string): string {
    return ssn.replace(/[-\s]/g, '');
  }

  /**
   * Convert an aggregated form line, stored as cents, to whole dollars.
   */
  private formatAmount(amount: number): number {
    return form1040WholeDollars(amount);
  }

  /**
   * Validate SSN format
   */
  private isValidSSN(ssn: string | undefined): boolean {
    if (!ssn) return false;
    const ssnPattern = /^\d{3}-?\d{2}-?\d{4}$/;
    return ssnPattern.test(ssn);
  }

  /**
   * Validate ZIP code format
   */
  private isValidZipCode(zip: string | undefined): boolean {
    if (!zip) return false;
    const zipPattern = /^\d{5}(-\d{4})?$/;
    return zipPattern.test(zip);
  }
}

// Export singleton instance
export const form1040XmlGenerator = new Form1040XmlGenerator();
