import { unsealDirectDepositFromForm1040Data } from './directDepositCrypto';
import { storedForm1040For2025, type Form1040LineKey2025 } from '@shared/form1040For2025';
import { storedForm1040For2026, type Form1040LineKey2026 } from '@shared/form1040For2026';
import type { Form1040PersonalInfo } from '../tax/form1040Generator';
import type {
  Form502PersonalInfo,
  MarylandSpecificInput,
  MarylandTaxResult,
} from '../tax/form502Generator';
import type {
  TaxCalculationResult,
  TaxHouseholdInput,
} from '../tax/policyEngineTaxCalculation';

type JsonRecord = Record<string, any>;

export function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

export function numberValue(...values: unknown[]): number {
  for (const value of values) {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function filingStatus(value: unknown): TaxHouseholdInput['filingStatus'] {
  const normalized = String(value || 'single');
  return normalized === 'widow' || normalized === 'qualifying_widow'
    ? 'qualifying_widow'
    : [
          'single',
          'married_joint',
          'married_separate',
          'head_of_household',
        ].includes(normalized)
      ? (normalized as TaxHouseholdInput['filingStatus'])
      : 'single';
}

/** The stored 2026 form lines, in the shape the printed copy reads. Cents. Other years pass through. */
function withLinesFor2026(data: JsonRecord): JsonRecord {
  const stored = storedForm1040For2026(data);
  if (!stored) return data;
  const cents = (key: Form1040LineKey2026) => (stored.lines[key] ?? 0) * 100;
  return {
    ...data,
    calculations: {
      totalIncome: cents('line9'),
      adjustedGrossIncome: cents('line11a'),
      taxableIncome: cents('line15'),
      incomeTax: cents('line16'),
      totalTax: cents('line24a'),
      totalCredits: cents('line19') + cents('line20') + cents('line32a') - cents('line32b'),
      refund: cents('line34') - cents('line37'),
      taxableSocialSecurity: (stored.taxableSocialSecurity ?? 0) * 100,
    },
    deductions: { deduction: cents('line12e'), standardDeductionAmount: cents('line12e') },
    credits: {
      eitc: cents('line27a'),
      childTaxCredit: cents('line19'),
      additionalChildTaxCredit: cents('line28'),
      premiumTaxCredit: (stored.premiumTaxCredit ?? 0) * 100,
      educationCredits: cents('line20') + cents('line29'),
      nonRefundableCredits: cents('line19') + cents('line20'),
      refundableCredits: cents('line32a') - cents('line32b'),
    },
  };
}

/** The stored 2025 form lines, in the shape the printed copy and the filing XML read. Cents. */
function withLinesFor2025(data: JsonRecord): JsonRecord {
  const stored = storedForm1040For2025(data);
  if (!stored) return data;
  const cents = (key: Form1040LineKey2025) => stored.lines[key] * 100;
  return {
    ...data,
    calculations: {
      totalIncome: cents('line9'),
      adjustedGrossIncome: cents('line11a'),
      taxableIncome: cents('line15'),
      incomeTax: cents('line16'),
      totalTax: cents('line24'),
      // Line 21 of the form. The refundable credits are payments, on line 32.
      totalCredits: cents('line19') + cents('line20'),
      refund: cents('line34') - cents('line37'),
      taxableSocialSecurity: (stored.taxableSocialSecurity ?? 0) * 100,
    },
    deductions: {
      deduction: cents('line12e') + cents('line13b'),
      standardDeductionAmount: cents('line12e'),
    },
    credits: {
      eitc: cents('line27a'),
      childTaxCredit: cents('line19'),
      additionalChildTaxCredit: cents('line28'),
      premiumTaxCredit: (stored.premiumTaxCredit ?? 0) * 100,
      educationCredits: cents('line20') + cents('line29'),
      nonRefundableCredits: cents('line19') + cents('line20'),
      refundableCredits: cents('line32'),
    },
  };
}

/**
 * Personal information, tax input and tax result for the Form 1040 and
 * Form 502 generators, read from a stored return. Both the PDF route and the
 * e-file XML step use it, so the signed XML and the PDF show the same figures.
 */
export function buildReturnDocumentData(federalReturn: any, marylandReturn?: any) {
  const federalData = withLinesFor2025(withLinesFor2026(record(federalReturn.form1040Data)));
  const taxpayer = record(federalData.taxpayerInfo ?? federalData.taxpayer);
  const spouse = record(federalData.spouseInfo ?? federalData.spouse);
  const address = record(federalData.address);
  const income = record(federalData.income);
  const calculations = record(federalData.calculations);
  const deductions = record(federalData.deductions);
  const credits = record(federalData.credits);
  const status = filingStatus(
    federalReturn.filingStatus ?? federalData.filingStatus,
  );
  const rawW2 = income.w2Income;
  const w2 = record(rawW2);
  const wages = numberValue(
    w2.taxpayerWages,
    w2.wages,
    typeof rawW2 === 'number' ? rawW2 : undefined,
    income.wages,
  );
  const dependents = Array.isArray(federalData.dependents)
    ? federalData.dependents.map((item: unknown) => {
        const dependent = record(item);
        return {
          firstName: String(dependent.firstName || ''),
          lastName: String(dependent.lastName || ''),
          ssn: String(dependent.ssn || ''),
          relationship: String(dependent.relationship || 'other dependent'),
          childTaxCredit: Boolean(
            dependent.childTaxCredit ?? dependent.qualifiesForChildTaxCredit,
          ),
          otherDepCredit: Boolean(
            dependent.otherDepCredit ??
            dependent.qualifiesForOtherDependentCredit,
          ),
        };
      })
    : [];
  const dd = record(unsealDirectDepositFromForm1040Data(federalData));
  const ddMode = String(dd.mode ?? '');
  const singleDeposit =
    ddMode === 'single' && dd.routingNumber && dd.accountNumber
      ? {
          refundRoutingNumber: String(dd.routingNumber).trim(),
          refundAccountType: (dd.accountType === 'savings' ? 'savings' : 'checking') as
            | 'checking'
            | 'savings',
          refundAccountNumber: String(dd.accountNumber).trim(),
        }
      : {};
  const form8888Allocations =
    ddMode === 'split_8888' && Array.isArray(dd.allocations) && dd.allocations.length >= 2
      ? dd.allocations.slice(0, 3).map((item: unknown) => {
          const alloc = record(item);
          return {
            routingNumber: String(alloc.routingNumber || '').trim(),
            accountType: (alloc.accountType === 'savings' ? 'savings' : 'checking') as
              | 'checking'
              | 'savings',
            accountNumber: String(alloc.accountNumber || '').trim(),
            amountCents: Math.round(numberValue(alloc.amountDollars) * 100),
          };
        })
      : undefined;

  const personalInfo: Form1040PersonalInfo = {
    taxpayerFirstName: String(taxpayer.firstName || ''),
    taxpayerLastName: String(taxpayer.lastName || ''),
    taxpayerSSN: String(taxpayer.ssn || ''),
    spouseFirstName: spouse.firstName ? String(spouse.firstName) : undefined,
    spouseLastName: spouse.lastName ? String(spouse.lastName) : undefined,
    spouseSSN: spouse.ssn ? String(spouse.ssn) : undefined,
    streetAddress: String(address.street || ''),
    aptNumber: address.apt ? String(address.apt) : undefined,
    city: String(address.city || ''),
    state: String(address.state || ''),
    zipCode: String(address.zipCode || ''),
    dependents,
    virtualCurrency: Boolean(
      federalData.virtualCurrency ?? taxpayer.virtualCurrency,
    ),
    ...singleDeposit,
    ...(form8888Allocations ? { form8888Allocations } : {}),
  };
  const taxInput: TaxHouseholdInput = {
    taxYear: federalReturn.taxYear,
    filingStatus: status,
    jurisdictionCode: 'MD',
    taxpayer: {
      age: numberValue(taxpayer.age, 0),
      isBlind: Boolean(taxpayer.isBlind),
      isDisabled: Boolean(taxpayer.isDisabled),
    },
    spouse:
      spouse.firstName || spouse.ssn
        ? {
            age: numberValue(spouse.age, 0),
            isBlind: Boolean(spouse.isBlind),
            isDisabled: Boolean(spouse.isDisabled),
          }
        : undefined,
    dependents: dependents.map((dependent) => ({
      age: numberValue(
        record(federalData.dependents?.[dependents.indexOf(dependent)]).age,
        0,
      ),
      relationship: dependent.relationship.toLowerCase().includes('child')
        ? ('child' as const)
        : ('other_dependent' as const),
    })),
    w2Income: {
      taxpayerWages: wages,
      spouseWages: numberValue(w2.spouseWages),
      federalWithholding: numberValue(
        w2.federalWithholding,
        income.federalWithholding,
      ),
      socialSecurityWithholding: numberValue(w2.socialSecurityWithholding),
      medicareWithholding: numberValue(w2.medicareWithholding),
    },
    selfEmploymentIncome: income.selfEmploymentIncome
      ? {
          gross: numberValue(record(income.selfEmploymentIncome).gross),
          expenses: numberValue(record(income.selfEmploymentIncome).expenses),
        }
      : undefined,
    interestIncome: numberValue(income.interest),
    dividendIncome: numberValue(income.dividends, income.dividendIncome),
    capitalGains: numberValue(income.capitalGains),
    unemploymentCompensation: numberValue(income.unemploymentCompensation),
    socialSecurityBenefits: numberValue(
      income.socialSecurityBenefits,
      Math.round(numberValue(record(federalData.sourceDocuments).ssa1099) * 100),
    ),
  };
  const totalIncome = numberValue(
    calculations.totalIncome,
    federalReturn.adjustedGrossIncome,
    wages,
  );
  const adjustedGrossIncome = numberValue(
    calculations.adjustedGrossIncome,
    federalReturn.adjustedGrossIncome,
  );
  const deduction = numberValue(
    deductions.deduction,
    deductions.standardDeductionAmount,
    deductions.standardDeduction,
  );
  const totalCredits = numberValue(
    calculations.totalCredits,
    credits.total,
    credits.totalCredits,
    numberValue(credits.eitc) + numberValue(credits.childTaxCredit),
  );
  const taxResult: TaxCalculationResult = {
    totalIncome,
    adjustedGrossIncome,
    deduction,
    taxableIncome: numberValue(
      calculations.taxableIncome,
      federalReturn.taxableIncome,
    ),
    taxableSocialSecurity: numberValue(calculations.taxableSocialSecurity),
    incomeTax: numberValue(
      calculations.incomeTax,
      calculations.incomeTaxBeforeCredits,
      federalReturn.totalTax,
    ),
    totalCredits,
    totalTax: numberValue(calculations.totalTax, federalReturn.totalTax),
    eitc: numberValue(credits.eitc, credits.earnedIncomeCredit),
    childTaxCredit: numberValue(credits.childTaxCredit),
    additionalChildTaxCredit: numberValue(credits.additionalChildTaxCredit),
    premiumTaxCredit: numberValue(credits.premiumTaxCredit),
    childDependentCareCredit: numberValue(credits.childDependentCareCredit),
    educationCredits: numberValue(credits.educationCredits),
    federalWithholding: numberValue(
      w2.federalWithholding,
      income.federalWithholding,
    ),
    estimatedTaxPayments: numberValue(income.estimatedTaxPayments),
    refund: numberValue(
      calculations.refund,
      calculations.refundAmount,
      federalReturn.refundAmount,
    ),
    deductionBreakdown: {
      standardDeduction: numberValue(
        deductions.standardDeductionAmount,
        deductions.standardDeduction,
      ),
      itemizedDeduction: numberValue(
        deductions.itemizedDeduction,
        deductions.itemizedDeductions,
      ),
      usedStandardDeduction: deductions.usedStandardDeduction !== false,
    },
    creditBreakdown: {
      nonRefundableCredits: numberValue(
        credits.nonRefundableCredits,
        credits.childTaxCredit,
      ),
      refundableCredits: numberValue(credits.refundableCredits, credits.eitc),
    },
    marginalTaxRate: numberValue(calculations.marginalTaxRate),
    effectiveTaxRate: numberValue(calculations.effectiveTaxRate),
  };

  if (!marylandReturn) return { personalInfo, taxInput, taxResult };

  const marylandData = record(marylandReturn.form502Data);
  const marylandCredits = record(marylandData.credits);
  const mdResult: MarylandTaxResult = {
    federalAGI: adjustedGrossIncome,
    marylandAdditions: numberValue(
      marylandData.marylandAdditions,
      marylandData.additions,
    ),
    marylandSubtractions: numberValue(
      marylandData.marylandSubtractions,
      marylandData.subtractions,
    ),
    marylandAGI: numberValue(
      marylandData.marylandAGI,
      marylandReturn.marylandAGI,
      adjustedGrossIncome,
    ),
    marylandStandardDeduction: numberValue(
      marylandData.marylandStandardDeduction,
      marylandData.standardDeduction,
    ),
    marylandItemizedDeduction: numberValue(
      marylandData.marylandItemizedDeduction,
      marylandData.itemizedDeduction,
    ),
    marylandDeduction: numberValue(
      marylandData.marylandDeduction,
      marylandData.deduction,
      deductions.standardDeductionAmount,
    ),
    marylandTaxableIncome: numberValue(
      marylandData.taxableIncome,
      marylandData.marylandTaxableIncome,
    ),
    marylandStateTax: numberValue(
      marylandData.marylandStateTax,
      marylandData.stateTax,
      marylandReturn.marylandTax,
    ),
    countyTax: numberValue(marylandData.countyTax, marylandReturn.countyTax),
    totalMarylandTax: numberValue(
      marylandData.totalMarylandTax,
      marylandReturn.marylandTax,
      marylandReturn.countyTax,
    ),
    marylandEITC: numberValue(marylandCredits.eitc, marylandData.marylandEITC),
    povertyLevelCredit: numberValue(
      marylandCredits.povertyLevel,
      marylandData.povertyLevelCredit,
    ),
    propertyTaxCredit: numberValue(marylandCredits.propertyTaxCredit),
    rentersTaxCredit: numberValue(marylandCredits.rentersTaxCredit),
    totalMarylandCredits: numberValue(
      marylandCredits.total,
      marylandData.totalMarylandCredits,
    ),
    taxAfterCredits: numberValue(
      marylandData.taxAfterCredits,
      marylandData.totalMarylandTax,
    ),
    marylandWithholding: numberValue(
      marylandData.marylandWithholding,
      marylandData.withholding,
    ),
    marylandRefund: numberValue(
      marylandData.marylandRefund,
      marylandReturn.stateRefund,
    ),
    countyRate: numberValue(marylandData.countyRate, marylandData.localTaxRate),
    effectiveMarylandRate: numberValue(
      marylandData.effectiveMarylandRate,
      marylandData.effectiveStateRate,
    ),
  };
  const mdPersonalInfo: Form502PersonalInfo = {
    ...personalInfo,
    county: String(marylandData.countyName || marylandReturn.countyCode || ''),
    marylandResident: marylandData.marylandResident !== false,
    dependents: dependents.map(
      ({ firstName, lastName, ssn, relationship }) => ({
        firstName,
        lastName,
        ssn,
        relationship,
      }),
    ),
  };
  const mdInput: MarylandSpecificInput & Partial<MarylandTaxResult> = {
    stateTaxRefund: numberValue(marylandData.stateTaxRefund),
    // Form 502 line 11: the Social Security included in federal AGI (the taxable part).
    socialSecurityBenefits: numberValue(taxResult.taxableSocialSecurity) || numberValue(income.socialSecurityBenefits),
    railroadRetirement: numberValue(marylandData.railroadRetirement),
    pensionIncome: numberValue(marylandData.pensionIncome),
    propertyTaxPaid: numberValue(marylandData.propertyTaxPaid),
    rentPaid: numberValue(marylandData.rentPaid),
    childcareExpenses: numberValue(marylandData.childcareExpenses),
    ...mdResult,
  };
  return { personalInfo, taxInput, taxResult, mdPersonalInfo, mdInput };
}
