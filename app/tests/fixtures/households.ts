/** Made-up households for filing tests. SSNs stay in the 900-70 test range. */
export type Person = { firstName?: string; lastName?: string; ssn: string; age: number };
export type Dependent = { firstName: string; lastName: string; ssn: string; age: number; relationship: string };
export type Address = { street: string; city: string; state: string; zipCode: string; county?: string };

export type Household = {
  id: string;
  firstName: string;
  lastName: string;
  state: string;
  filingStatus: 'single' | 'married_joint' | 'married_separate' | 'head_of_household';
  dependents: number;
  wages: number;
  interest: number;
  otherIncome: number;
  taxYear: 2025 | 2026;
  scenario: string;
  taxpayer: Person;
  spouse?: Person;
  dependentList: Dependent[];
  address: Address;
};

export const HOUSEHOLDS: readonly Household[] = [
  {
    id: 'test-single-wages',
    firstName: 'Pat', lastName: 'Test-Single', state: 'PA', filingStatus: 'single',
    dependents: 0, wages: 38000, interest: 0, otherIncome: 0, taxYear: 2025,
    scenario: 'Single filer with one W-2 in Pennsylvania. Federal estimate and PA-40.',
    taxpayer: { ssn: '900-70-0101', age: 40 },
    dependentList: [],
    address: { street: '1 Test Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
  },
  {
    id: 'test-family-two-children',
    firstName: 'Jordan', lastName: 'Test-Family', state: 'OH', filingStatus: 'married_joint',
    dependents: 2, wages: 52000, interest: 120, otherIncome: 0, taxYear: 2025,
    scenario: 'Married couple with two children in Ohio. Earned income credit and child tax credit.',
    taxpayer: { ssn: '900-70-0201', age: 34 },
    spouse: { firstName: 'Alex', lastName: 'Test-Family', ssn: '900-70-0202', age: 33 },
    dependentList: [
      { firstName: 'Robin', lastName: 'Test-Family', ssn: '900-70-0203', age: 8, relationship: 'child' },
      { firstName: 'Sky', lastName: 'Test-Family', ssn: '900-70-0204', age: 5, relationship: 'child' },
    ],
    address: { street: '2 Test Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
  },
  {
    id: 'test-parent-one-child',
    firstName: 'Casey', lastName: 'Test-Parent', state: 'VA', filingStatus: 'head_of_household',
    dependents: 1, wages: 31000, interest: 0, otherIncome: 0, taxYear: 2025,
    scenario: 'Head of household with one child in Virginia.',
    taxpayer: { ssn: '900-70-0301', age: 29 },
    dependentList: [{ firstName: 'Quinn', lastName: 'Test-Parent', ssn: '900-70-0302', age: 6, relationship: 'child' }],
    address: { street: '3 Test Court', city: 'Richmond', state: 'VA', zipCode: '23219' },
  },
  {
    id: 'test-retiree-pension',
    firstName: 'Riley', lastName: 'Test-Retired', state: 'DE', filingStatus: 'single',
    dependents: 0, wages: 0, interest: 900, otherIncome: 21000, taxYear: 2025,
    scenario: 'Retiree with a pension and interest in Delaware.',
    taxpayer: { ssn: '900-70-0401', age: 68 },
    dependentList: [],
    address: { street: '4 Test Road', city: 'Dover', state: 'DE', zipCode: '19901' },
  },
  {
    id: 'test-border-commuter',
    firstName: 'Sam', lastName: 'Test-Commuter', state: 'MD', filingStatus: 'single',
    dependents: 0, wages: 44000, interest: 40, otherIncome: 0, taxYear: 2025,
    scenario: 'Single filer in Maryland who works in Pennsylvania. County and nonresident questions.',
    taxpayer: { ssn: '900-70-0501', age: 31 },
    dependentList: [],
    address: { street: '5 Test Place', city: 'Baltimore', state: 'MD', zipCode: '21201', county: 'baltimore_city' },
  },
  {
    id: 'test-2026-family-two-children',
    firstName: 'Morgan', lastName: 'Test-Newyear', state: 'NC', filingStatus: 'married_joint',
    dependents: 2, wages: 41000, interest: 80, otherIncome: 0, taxYear: 2026,
    scenario: 'Tax year 2026. Married couple with two children in North Carolina. Part of the credits would be paid out.',
    taxpayer: { ssn: '900-70-0601', age: 36 },
    spouse: { firstName: 'Taylor', lastName: 'Test-Newyear', ssn: '900-70-0602', age: 35 },
    dependentList: [
      { firstName: 'Avery', lastName: 'Test-Newyear', ssn: '900-70-0603', age: 10, relationship: 'child' },
      { firstName: 'Rowan', lastName: 'Test-Newyear', ssn: '900-70-0604', age: 4, relationship: 'child' },
    ],
    address: { street: '6 Test Circle', city: 'Raleigh', state: 'NC', zipCode: '27601' },
  },
  {
    id: 'test-2026-single-wages',
    firstName: 'Drew', lastName: 'Test-Worker', state: 'PA', filingStatus: 'single',
    dependents: 0, wages: 36000, interest: 0, otherIncome: 0, taxYear: 2026,
    scenario: 'Tax year 2026. Single filer with one W-2 in Pennsylvania. No credit is paid out.',
    taxpayer: { ssn: '900-70-0701', age: 44 },
    dependentList: [],
    address: { street: '7 Test Drive', city: 'Pittsburgh', state: 'PA', zipCode: '15222' },
  },
  {
    id: 'test-2026-retiree-pension',
    firstName: 'Lee', lastName: 'Test-Senior', state: 'NM', filingStatus: 'single',
    dependents: 0, wages: 0, interest: 600, otherIncome: 27000, taxYear: 2026,
    scenario: 'Tax year 2026. Retiree aged 70 with a pension in New Mexico. The senior deduction applies.',
    taxpayer: { ssn: '900-70-0801', age: 70 },
    dependentList: [],
    address: { street: '8 Test Loop', city: 'Santa Fe', state: 'NM', zipCode: '87501' },
  },
  {
    id: 'test-joint-ready-to-sign',
    firstName: 'Jamie', lastName: 'Test-Couple', state: 'PA', filingStatus: 'married_joint',
    dependents: 0, wages: 46000, interest: 50, otherIncome: 0, taxYear: 2025,
    scenario: 'Married couple in Pennsylvania with a reviewed return ready for both spouses to sign Form 8879.',
    taxpayer: { ssn: '900-70-0901', age: 38 },
    spouse: { firstName: 'Dana', lastName: 'Test-Couple', ssn: '900-70-0902', age: 37 },
    dependentList: [],
    address: { street: '9 Test Avenue', city: 'Philadelphia', state: 'PA', zipCode: '19107' },
  },
];
