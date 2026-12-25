import { Builder } from 'xml2js';
import { nanoid } from 'nanoid';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { validateXML as xmllintValidate } from 'xmllint-wasm';
import type {
  FormPA40PersonalInfo,
  PennsylvaniaSpecificInput,
  PATaxResult,
} from './formPA40Generator';
import type { TaxCalculationResult, TaxHouseholdInput } from './taxFormTypes';
import type { ValidationError } from './taxXmlTypes';
export type { ValidationError };

export const PA_EFILE_XSD_FILENAME = 'pa-efile-pa40.xsd';
export const PA_EFILE_XSD_PATH = `integrations/state/schema/xsd/${PA_EFILE_XSD_FILENAME}`;

/**
 * Pennsylvania Form PA-40 XML Generator (PA e-File Format)
 *
 * Generates Pennsylvania Department of Revenue e-file-compatible XML for
 * electronic submission of PA-40 (Personal Income Tax Return) through the
 * IRS MeF state/local return program.
 *
 * Features:
 * - PA e-File XML schema structure validated against pa-efile-pa40.xsd
 * - Maps PA-40 line items to XML elements
 * - Eight Pennsylvania classes of income (72 P.S. § 7303)
 * - PA Tax Forgiveness Credit (Schedule SP — 72 P.S. § 7307.7)
 * - Working Pennsylvanians Tax Credit (10% of federal EITC, refundable for TY2025)
 * - Philadelphia Wage Tax supplemental data (Sterling Act — 53 P.S. § 15971)
 * - Generates unique submission IDs (PA-40 prefix)
 * - XSD validation via validateXML() using xmllint-wasm (libxml2/WebAssembly)
 *
 * SCHEMA STATUS:
 * - The XML envelope structure (Header, Filer, SSN format, FilingStatus,
 *   returnVersion attribute) is validated against the project XSD at:
 *     integrations/state/schema/xsd/pa-efile-pa40.xsd
 * - The XSD element names are modeled on the PA DOR e-file developer spec
 *   and the IRS MeF state return schema conventions.
 * - FormPA40 body content uses xs:any (processContents="skip") — field-level
 *   validation is performed upstream by the PA tax calculation engine.
 *
 * REMAINING PRODUCTION REQUIREMENTS:
 * 1. PA DOR e-file credentials (ERA ID + PIN from PA Department of Revenue)
 * 2. Digital signature per PA DOR e-file requirements
 * 3. PA DOR software certification for the VITA provider
 *
 * PA DOR e-File Resources:
 * - PA DOR: https://www.revenue.pa.gov/
 * - myPATH (PA's MeF portal): https://mypath.revenue.pa.gov/
 */

export interface FormPA40XmlOptions {
  taxYear: number;
  preparerName?: string;
  preparerPTIN?: string;
  preparerEIN?: string;
  softwareId?: string;
  softwareVersion?: string;
}

export interface FormPA40XmlHeader extends Record<string, unknown> {
  TaxYear: number;
  FormType: string;
  SubmissionId: string;
  SubmissionTimestamp: string;
  Filer: {
    PrimaryTaxpayer: {
      FirstName: string;
      LastName: string;
      SSN: string;
    };
    Address: {
      StreetAddress: string;
      ApartmentNumber?: string;
      City: string;
      State: string;
      ZipCode: string;
    };
    PhiladelphiaResident: string;
    Spouse?: {
      FirstName: string;
      LastName: string;
      SSN: string;
    };
    Dependents?: {
      Dependent: Array<{
        FirstName: string;
        LastName: string;
        SSN: string;
        Relationship: string;
      }>;
    };
  };
  FilingStatus: string;
  Preparer?: {
    Name: string;
    PTIN?: string;
    EIN?: string;
  };
  Software?: {
    SoftwareId: string;
    Version: string;
  };
}

export interface FormPA40XmlData extends Record<string, unknown> {
  Income?: {
    Compensation?: string;
    Interest?: string;
    Dividends?: string;
    NetBusinessProfit?: string;
    NetGainFromProperty?: string;
    RentalRoyaltyIncome?: string;
    EstateTrustIncome?: string;
    GamblingWinnings?: string;
    TotalPAIncome?: string;
  };
  Tax?: {
    PAFlatRate?: string;
    StateTax?: string;
  };
  Credits?: {
    TaxForgivenessCredit?: string;
    ForgivenessPct?: string;
    WorkingPennsylvaniansTaxCredit?: string;
    FederalEitc?: string;
    WorkingPennsylvaniansTaxCreditPercent?: string;
    TotalCredits?: string;
  };
  TaxAfterCredits?: string;
  Payments?: {
    PAWithholding?: string;
    EstimatedPayments?: string;
    TotalPayments?: string;
  };
  RefundOrOwed?: {
    Amount?: string;
    Type?: string;
  };
  PhillyWageTax?: {
    TaxableWages?: string;
    Rate?: string;
    GrossLiability?: string;
    WageTaxWithheld?: string;
    BalanceDueOrRefund?: string;
    IsResident?: string;
  };
  AdditionalInfo?: {
    EffectivePARate?: string;
  };
}

export class FormPA40XmlGenerator {
  private xmlBuilder: Builder;

  constructor() {
    this.xmlBuilder = new Builder({
      xmldec: { version: '1.0', encoding: 'UTF-8' },
      renderOpts: { pretty: true, indent: '  ' },
    });
  }

  /**
   * Generate PA-40 XML in Pennsylvania e-File format.
   */
  async generateFormPA40XML(
    personalInfo: FormPA40PersonalInfo,
    taxInput: TaxHouseholdInput,
    federalTaxResult: TaxCalculationResult,
    paTaxResult: PATaxResult,
    paInput: PennsylvaniaSpecificInput,
    options: FormPA40XmlOptions,
  ): Promise<string> {
    const errors = this.validateRequiredFields(personalInfo, taxInput);
    if (errors.length > 0) {
      throw new Error(
        `Validation failed: ${errors.map((e) => `${e.field}: ${e.message}`).join(', ')}`,
      );
    }

    const submissionId = this.generateSubmissionId();

    const returnData = {
      PennsylvaniaReturn: {
        $: {
          xmlns: 'http://www.revenue.pa.gov/efile',
          'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
          returnVersion: `${options.taxYear}v1.0`,
        },
        Header: this.buildHeader(personalInfo, taxInput, options, submissionId),
        FormPA40: this.buildFormPA40(
          personalInfo,
          taxInput,
          federalTaxResult,
          paTaxResult,
          paInput,
        ),
      },
    };

    return this.xmlBuilder.buildObject(returnData);
  }

  private validateRequiredFields(
    personalInfo: FormPA40PersonalInfo,
    taxInput: TaxHouseholdInput,
  ): ValidationError[] {
    const errors: ValidationError[] = [];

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

    return errors;
  }

  private buildHeader(
    personalInfo: FormPA40PersonalInfo,
    taxInput: TaxHouseholdInput,
    options: FormPA40XmlOptions,
    submissionId: string,
  ): FormPA40XmlHeader {
    const header: FormPA40XmlHeader = {
      TaxYear: options.taxYear,
      FormType: 'PA40',
      SubmissionId: submissionId,
      SubmissionTimestamp: new Date().toISOString(),
      Filer: {
        PrimaryTaxpayer: {
          FirstName: personalInfo.taxpayerFirstName,
          LastName: personalInfo.taxpayerLastName,
          SSN: this.formatSSNForXML(personalInfo.taxpayerSSN),
        },
        Address: {
          StreetAddress: personalInfo.streetAddress,
          ...(personalInfo.aptNumber && {
            ApartmentNumber: personalInfo.aptNumber,
          }),
          City: personalInfo.city,
          State: personalInfo.state,
          ZipCode: personalInfo.zipCode,
        },
        PhiladelphiaResident: personalInfo.philadelphiaResident
          ? 'true'
          : 'false',
      },
      FilingStatus: this.mapFilingStatusToXML(taxInput.filingStatus),
    };

    if (taxInput.filingStatus === 'married_joint' && personalInfo.spouseSSN) {
      header.Filer.Spouse = {
        FirstName: personalInfo.spouseFirstName || '',
        LastName: personalInfo.spouseLastName || '',
        SSN: this.formatSSNForXML(personalInfo.spouseSSN),
      };
    }

    if (personalInfo.dependents && personalInfo.dependents.length > 0) {
      header.Filer.Dependents = {
        Dependent: personalInfo.dependents.map((dep) => ({
          FirstName: dep.firstName,
          LastName: dep.lastName,
          SSN: this.formatSSNForXML(dep.ssn),
          Relationship: dep.relationship,
        })),
      };
    }

    if (options.preparerName) {
      header.Preparer = {
        Name: options.preparerName,
        ...(options.preparerPTIN && { PTIN: options.preparerPTIN }),
        ...(options.preparerEIN && { EIN: options.preparerEIN }),
      };
    }

    if (options.softwareId) {
      header.Software = {
        SoftwareId: options.softwareId,
        Version: options.softwareVersion || '1.0',
      };
    }

    return header;
  }

  private buildFormPA40(
    personalInfo: FormPA40PersonalInfo,
    _taxInput: TaxHouseholdInput,
    federalTaxResult: TaxCalculationResult,
    paTaxResult: PATaxResult,
    _paInput: PennsylvaniaSpecificInput,
  ): FormPA40XmlData {
    const formPA40: FormPA40XmlData = {
      Income: {
        Compensation: this.formatAmount(paTaxResult.income.compensationIncome),
        Interest: this.formatAmount(paTaxResult.income.interestIncome),
        Dividends: this.formatAmount(paTaxResult.income.dividendIncome),
        NetBusinessProfit: this.formatAmount(
          paTaxResult.income.netBusinessProfit,
        ),
        NetGainFromProperty: this.formatAmount(
          paTaxResult.income.netGainFromProperty,
        ),
        RentalRoyaltyIncome: this.formatAmount(
          paTaxResult.income.rentalRoyaltyIncome,
        ),
        EstateTrustIncome: this.formatAmount(
          paTaxResult.income.estateTrustIncome,
        ),
        GamblingWinnings: this.formatAmount(
          paTaxResult.income.gamblingWinnings,
        ),
        TotalPAIncome: this.formatAmount(paTaxResult.totalPATaxableIncome),
      },

      Tax: {
        PAFlatRate: (paTaxResult.paFlatTaxRate * 100).toFixed(2),
        StateTax: this.formatAmount(paTaxResult.paStateTax),
      },

      Credits: {
        TaxForgivenessCredit: this.formatAmount(
          paTaxResult.credits.paTaxForgiveness,
        ),
        ForgivenessPct: (paTaxResult.credits.forgivenessPct * 100).toFixed(0),
        WorkingPennsylvaniansTaxCredit: this.formatAmount(
          paTaxResult.credits.workingPennsylvaniansTaxCredit,
        ),
        ...(federalTaxResult.eitc > 0 && {
          FederalEitc: this.formatAmount(federalTaxResult.eitc),
          WorkingPennsylvaniansTaxCreditPercent: String(
            paTaxResult.credits.workingPennsylvaniansTaxCreditPercent,
          ),
        }),
        TotalCredits: this.formatAmount(paTaxResult.credits.totalCredits),
      },

      TaxAfterCredits: this.formatAmount(paTaxResult.taxAfterCredits),

      Payments: {
        PAWithholding: this.formatAmount(paTaxResult.paWithholding),
        EstimatedPayments: this.formatAmount(paTaxResult.estimatedPayments),
        TotalPayments: this.formatAmount(paTaxResult.totalPayments),
      },

      RefundOrOwed: {
        Amount: this.formatAmount(Math.abs(paTaxResult.refund)),
        Type: paTaxResult.refund >= 0 ? 'Refund' : 'Owed',
      },

      AdditionalInfo: {
        EffectivePARate: paTaxResult.effectivePARate.toFixed(4),
      },
    };

    if (paTaxResult.phillyWageTax) {
      formPA40.PhillyWageTax = {
        TaxableWages: this.formatAmount(paTaxResult.phillyWageTax.taxableWages),
        Rate: (paTaxResult.phillyWageTax.rate * 100).toFixed(4),
        GrossLiability: this.formatAmount(
          paTaxResult.phillyWageTax.grossWageTaxLiability,
        ),
        WageTaxWithheld: this.formatAmount(
          paTaxResult.phillyWageTax.wageTaxWithheld,
        ),
        BalanceDueOrRefund: this.formatAmount(
          Math.abs(paTaxResult.phillyWageTax.balanceDueOrRefund),
        ),
        IsResident: paTaxResult.phillyWageTax.isResident ? 'true' : 'false',
      };
    }

    return formPA40;
  }

  /**
   * Generate unique submission ID for PA e-File.
   */
  private generateSubmissionId(): string {
    // YYYYMMDDHHMMSS in UTC.
    const timestamp = new Date()
      .toISOString()
      .replace(/\.\d+Z$/, '')
      .replace(/[-:T]/g, '');
    const random = nanoid(10).toUpperCase();
    return `PA40-${timestamp}-${random}`;
  }

  private isValidSSN(ssn: string | undefined): boolean {
    if (!ssn) return false;
    return /^\d{3}-\d{2}-\d{4}$/.test(ssn);
  }

  private isValidZipCode(zip: string | undefined): boolean {
    if (!zip) return false;
    return /^\d{5}(-\d{4})?$/.test(zip);
  }

  private formatSSNForXML(ssn: string): string {
    return ssn.replace(/-/g, '');
  }

  private formatAmount(amount: number): string {
    return amount.toFixed(2);
  }

  private mapFilingStatusToXML(status: string): string {
    const statusMap: Record<string, string> = {
      single: 'Single',
      married_joint: 'MarriedFilingJointly',
      married_separate: 'MarriedFilingSeparately',
      head_of_household: 'HeadOfHousehold',
      qualifying_widow: 'QualifyingWidow',
    };
    return statusMap[status] || 'Single';
  }

  /**
   * Validate generated XML against the PA e-File XSD schema.
   *
   * Uses xmllint-wasm (libxml2 compiled to WebAssembly) — the same
   * underlying C library used by the PA DOR e-file gateway — with zero
   * native binary compilation and no Node.js version constraints.
   *
   * The XSD at PA_EFILE_XSD_PATH validates:
   *   - PennsylvaniaReturn root element with required returnVersion attribute
   *   - Header element ordering (TaxYear, FormType, SubmissionId, Filer, FilingStatus)
   *   - Filer identity: PrimaryTaxpayer SSN as 9 bare digits, required name/address fields
   *   - FilingStatus enumeration
   *   - Optional Spouse and Dependent SSN formats
   *   - FormPA40 body via xs:any (field-level content validated upstream)
   *
   * @returns Promise resolving to { valid, errors } — never throws on validation failure.
   */
  async validateXML(
    xml: string,
  ): Promise<{ valid: boolean; errors: string[] }> {
    // VITA_SCHEMA_ROOT lets a deployment start outside app/. Default: the working directory.
    const xsdPath = resolve(
      process.env.VITA_SCHEMA_ROOT ?? process.cwd(),
      PA_EFILE_XSD_PATH,
    );
    let xsdContent: string;
    try {
      xsdContent = readFileSync(xsdPath, 'utf-8');
    } catch {
      throw new Error(
        `PA e-file XSD not found at ${xsdPath}. Set VITA_SCHEMA_ROOT to the folder that holds integrations/.`,
      );
    }

    const result = await xmllintValidate({
      xml: [{ fileName: 'pa-form-pa40.xml', contents: xml }],
      schema: [{ fileName: PA_EFILE_XSD_FILENAME, contents: xsdContent }],
    });

    return {
      valid: result.valid,
      errors: result.errors.map((e) => e.rawMessage.trim()),
    };
  }
}
