/** The Pennsylvania form as typed text, and its conversion to and from the request the server takes. */

export const PA_MONEY_FIELDS = [
  ['compensationIncome', 'Compensation (wages)'],
  ['interestIncome', 'Interest income'],
  ['dividendIncome', 'Dividend income'],
  ['netBusinessProfit', 'Net business profit'],
  ['netGainFromProperty', 'Net gain from sale of property'],
  ['rentalRoyaltyIncome', 'Rents, royalties, patents'],
  ['estateTrustIncome', 'Estate and trust income'],
  ['gamblingWinnings', 'Gambling and lottery winnings'],
] as const;

export interface PaForm {
  taxYear: string;
  compensationIncome: string;
  interestIncome: string;
  dividendIncome: string;
  netBusinessProfit: string;
  netGainFromProperty: string;
  rentalRoyaltyIncome: string;
  estateTrustIncome: string;
  gamblingWinnings: string;
  paWithholding: string;
  estimatedPayments: string;
  paResidentCredit: string;
  federalEarnedIncomeCredit: string;
  eligibilityIncomeDollars: string;
  filingCategory: string;
  dependentChildren: string;
  includeSpouse: boolean;
  spouseNetBusinessProfit: string;
  spouseNetGainFromProperty: string;
  spouseRentalRoyaltyIncome: string;
  includePhiladelphia: boolean;
  phillyStatus: string;
  wagesBeforeJuly1: string;
  wagesOnOrAfterJuly1: string;
  wageTaxWithheld: string;
}

export const emptyPaForm = (): PaForm => ({
  taxYear: '2025',
  compensationIncome: '',
  interestIncome: '',
  dividendIncome: '',
  netBusinessProfit: '',
  netGainFromProperty: '',
  rentalRoyaltyIncome: '',
  estateTrustIncome: '',
  gamblingWinnings: '',
  paWithholding: '',
  estimatedPayments: '',
  paResidentCredit: '0',
  federalEarnedIncomeCredit: '0',
  eligibilityIncomeDollars: '',
  filingCategory: '',
  dependentChildren: '0',
  includeSpouse: false,
  spouseNetBusinessProfit: '',
  spouseNetGainFromProperty: '',
  spouseRentalRoyaltyIncome: '',
  includePhiladelphia: false,
  phillyStatus: 'resident',
  wagesBeforeJuly1: '',
  wagesOnOrAfterJuly1: '',
  wageTaxWithheld: '',
});

const wholeDollars = (v: string) => (v.trim() === '' ? 0 : Number(v));

export function paBodyFromForm(form: PaForm) {
  return {
    taxYear: Number(form.taxYear),
    ...(Object.fromEntries(PA_MONEY_FIELDS.map(([key]) => [key, wholeDollars(form[key])])) as Record<(typeof PA_MONEY_FIELDS)[number][0], number>),
    paWithholding: wholeDollars(form.paWithholding),
    estimatedPayments: wholeDollars(form.estimatedPayments),
    paResidentCredit: wholeDollars(form.paResidentCredit),
    federalEarnedIncomeCredit: wholeDollars(form.federalEarnedIncomeCredit),
    taxForgiveness: {
      eligibilityIncomeDollars: wholeDollars(form.eligibilityIncomeDollars),
      filingCategory: form.filingCategory,
      dependentChildren: Number(form.dependentChildren),
    },
    ...(form.includeSpouse
      ? {
          spouse: {
            netBusinessProfit: wholeDollars(form.spouseNetBusinessProfit),
            netGainFromProperty: wholeDollars(form.spouseNetGainFromProperty),
            rentalRoyaltyIncome: wholeDollars(form.spouseRentalRoyaltyIncome),
          },
        }
      : {}),
    ...(form.includePhiladelphia
      ? {
          philadelphia: {
            resident: form.phillyStatus === 'resident',
            wagesBeforeJuly1: wholeDollars(form.wagesBeforeJuly1),
            wagesOnOrAfterJuly1: wholeDollars(form.wagesOnOrAfterJuly1),
            wageTaxWithheld: wholeDollars(form.wageTaxWithheld),
          },
        }
      : {}),
  };
}

const text = (value: unknown, fallback = ''): string => (typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback);

/** A stored record's input back into the form. Anything missing or odd falls back to the empty form's value. */
export function paFormFromInput(input: unknown): PaForm {
  const base = emptyPaForm();
  if (!input || typeof input !== 'object') return base;
  const data = input as Record<string, unknown>;
  const forgiveness = (data.taxForgiveness && typeof data.taxForgiveness === 'object' ? data.taxForgiveness : {}) as Record<string, unknown>;
  const spouse = data.spouse && typeof data.spouse === 'object' ? (data.spouse as Record<string, unknown>) : null;
  const philly = data.philadelphia && typeof data.philadelphia === 'object' ? (data.philadelphia as Record<string, unknown>) : null;
  const form: PaForm = {
    ...base,
    taxYear: text(data.taxYear, base.taxYear),
    paWithholding: text(data.paWithholding),
    estimatedPayments: text(data.estimatedPayments),
    paResidentCredit: text(data.paResidentCredit, base.paResidentCredit),
    federalEarnedIncomeCredit: text(data.federalEarnedIncomeCredit, base.federalEarnedIncomeCredit),
    eligibilityIncomeDollars: text(forgiveness.eligibilityIncomeDollars),
    filingCategory: typeof forgiveness.filingCategory === 'string' ? forgiveness.filingCategory : '',
    dependentChildren: text(forgiveness.dependentChildren, base.dependentChildren),
  };
  for (const [key] of PA_MONEY_FIELDS) form[key] = text(data[key]);
  if (spouse) {
    form.includeSpouse = true;
    form.spouseNetBusinessProfit = text(spouse.netBusinessProfit);
    form.spouseNetGainFromProperty = text(spouse.netGainFromProperty);
    form.spouseRentalRoyaltyIncome = text(spouse.rentalRoyaltyIncome);
  }
  if (philly) {
    form.includePhiladelphia = true;
    form.phillyStatus = philly.resident === false ? 'nonresident' : 'resident';
    form.wagesBeforeJuly1 = text(philly.wagesBeforeJuly1);
    form.wagesOnOrAfterJuly1 = text(philly.wagesOnOrAfterJuly1);
    form.wageTaxWithheld = text(philly.wageTaxWithheld);
  }
  return form;
}
