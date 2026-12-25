/**
 * Representative W-2 fixtures for extraction/mapping tests (2024).
 * These are synthetic; SSNs are obviously fake test values.
 */

export interface Box12Code {
  code: string;
  amount: number;
}

export interface W2Sample {
  taxYear: number;
  employerName: string;
  employeeName: string;
  employeeSSN: string;
  box1_wages: number;
  box2_federalTaxWithheld: number;
  box3_socialSecurityWages?: number;
  box4_socialSecurityTaxWithheld?: number;
  box5_medicareWages?: number;
  box6_medicareTaxWithheld?: number;
  box7_socialSecurityTips: number;
  box12_codes: Box12Code[];
  box13_retirementPlan: boolean;
  box16_stateWages: number;
  box17_stateIncomeTax: number;
  box20_localityName: string;
}

export const w2Samples: Record<string, W2Sample> = {
  standard2024: {
    taxYear: 2024,
    employerName: 'Maryland Tech Solutions Inc',
    employeeName: 'Jordan Sample',
    employeeSSN: '900-00-1234',
    box1_wages: 45000,
    box2_federalTaxWithheld: 5400,
    box3_socialSecurityWages: 48600,
    box4_socialSecurityTaxWithheld: 3013.2,
    box5_medicareWages: 48600,
    box6_medicareTaxWithheld: 704.7,
    box7_socialSecurityTips: 0,
    box12_codes: [{ code: 'D', amount: 3600 }],
    box13_retirementPlan: true,
    box16_stateWages: 45000,
    box17_stateIncomeTax: 2475,
    box20_localityName: 'Baltimore City',
  },

  highEarner2024: {
    taxYear: 2024,
    employerName: 'Chesapeake Financial Group',
    employeeName: 'Alex Highearner',
    employeeSSN: '900-00-5678',
    box1_wages: 125000,
    box2_federalTaxWithheld: 30000,
    box3_socialSecurityWages: 168600,
    box4_socialSecurityTaxWithheld: 10453.2,
    box5_medicareWages: 132500,
    box6_medicareTaxWithheld: 1921.25,
    box7_socialSecurityTips: 0,
    box12_codes: [
      { code: 'D', amount: 23000 },
      { code: 'DD', amount: 14400 },
    ],
    box13_retirementPlan: true,
    box16_stateWages: 125000,
    box17_stateIncomeTax: 6875,
    box20_localityName: 'Montgomery County',
  },

  restaurantWorkerWithTips2024: {
    taxYear: 2024,
    employerName: 'Harbor View Restaurant',
    employeeName: 'Sam Server',
    employeeSSN: '900-00-2468',
    box1_wages: 28000,
    box2_federalTaxWithheld: 2200,
    box3_socialSecurityWages: 28000,
    box4_socialSecurityTaxWithheld: 1736,
    box5_medicareWages: 28000,
    box6_medicareTaxWithheld: 406,
    box7_socialSecurityTips: 12000,
    box12_codes: [],
    box13_retirementPlan: false,
    box16_stateWages: 28000,
    box17_stateIncomeTax: 1540,
    box20_localityName: 'Baltimore County',
  },

  dualJobs2024_First: {
    taxYear: 2024,
    employerName: 'Acme Warehouse',
    employeeName: 'Casey Dual',
    employeeSSN: '900-00-1357',
    box1_wages: 35000,
    box2_federalTaxWithheld: 3500,
    box7_socialSecurityTips: 0,
    box12_codes: [],
    box13_retirementPlan: false,
    box16_stateWages: 35000,
    box17_stateIncomeTax: 1925,
    box20_localityName: 'Anne Arundel County',
  },

  dualJobs2024_Second: {
    taxYear: 2024,
    employerName: 'Nightowl Logistics',
    employeeName: 'Casey Dual',
    employeeSSN: '900-00-1357',
    box1_wages: 15000,
    box2_federalTaxWithheld: 1200,
    box7_socialSecurityTips: 0,
    box12_codes: [],
    box13_retirementPlan: false,
    box16_stateWages: 15000,
    box17_stateIncomeTax: 825,
    box20_localityName: 'Anne Arundel County',
  },
};
