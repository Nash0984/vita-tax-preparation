/**
 * Made-up households for the demo. Every name starts with "Practice", no
 * identifier of a real person appears, and the states are spread over several
 * jurisdictions with Maryland as one of them. Rows are seeded under the demo
 * tenant only, assigned to the demo preparer, with fixed ids so a second seed
 * changes nothing.
 */
import { vitaIntakeSessions } from '@shared/schema';
import { computeRetentionDeadline } from '../../compliance/retention.service';

/** Made-up identity and address details for the preparer's form. The numbers are in the range no real person holds. */
export type PracticePerson = { firstName?: string; lastName?: string; ssn: string; age: number };
export type PracticeDependent = { firstName: string; lastName: string; ssn: string; age: number; relationship: string };
export type PracticeAddress = { street: string; city: string; state: string; zipCode: string; county?: string };

export type PracticeHousehold = {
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
  taxpayer: PracticePerson;
  spouse?: PracticePerson;
  dependentList: PracticeDependent[];
  address: PracticeAddress;
};

export const PRACTICE_HOUSEHOLDS: readonly PracticeHousehold[] = [
  {
    id: 'practice-single-wages',
    firstName: 'Pat', lastName: 'Practice-Single', state: 'PA', filingStatus: 'single',
    dependents: 0, wages: 38000, interest: 0, otherIncome: 0, taxYear: 2025,
    scenario: 'Single filer with one W-2 in Pennsylvania. Federal estimate and PA-40.',
    taxpayer: { ssn: '900-70-0101', age: 40 },
    dependentList: [],
    address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
  },
  {
    id: 'practice-family-two-children',
    firstName: 'Jordan', lastName: 'Practice-Family', state: 'OH', filingStatus: 'married_joint',
    dependents: 2, wages: 52000, interest: 120, otherIncome: 0, taxYear: 2025,
    scenario: 'Married couple with two children in Ohio. Earned income credit and child tax credit.',
    taxpayer: { ssn: '900-70-0201', age: 34 },
    spouse: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
    dependentList: [
      { firstName: 'Robin', lastName: 'Practice-Family', ssn: '900-70-0203', age: 8, relationship: 'child' },
      { firstName: 'Sky', lastName: 'Practice-Family', ssn: '900-70-0204', age: 5, relationship: 'child' },
    ],
    address: { street: '2 Practice Lane', city: 'Columbus', state: 'OH', zipCode: '43215' },
  },
  {
    id: 'practice-parent-one-child',
    firstName: 'Casey', lastName: 'Practice-Parent', state: 'VA', filingStatus: 'head_of_household',
    dependents: 1, wages: 31000, interest: 0, otherIncome: 0, taxYear: 2025,
    scenario: 'Head of household with one child in Virginia.',
    taxpayer: { ssn: '900-70-0301', age: 29 },
    dependentList: [{ firstName: 'Quinn', lastName: 'Practice-Parent', ssn: '900-70-0302', age: 6, relationship: 'child' }],
    address: { street: '3 Practice Court', city: 'Richmond', state: 'VA', zipCode: '23219' },
  },
  {
    id: 'practice-retiree-pension',
    firstName: 'Riley', lastName: 'Practice-Retired', state: 'DE', filingStatus: 'single',
    dependents: 0, wages: 0, interest: 900, otherIncome: 21000, taxYear: 2025,
    scenario: 'Retiree with a pension and interest in Delaware.',
    taxpayer: { ssn: '900-70-0401', age: 68 },
    dependentList: [],
    address: { street: '4 Practice Road', city: 'Dover', state: 'DE', zipCode: '19901' },
  },
  {
    id: 'practice-border-commuter',
    firstName: 'Sam', lastName: 'Practice-Commuter', state: 'MD', filingStatus: 'single',
    dependents: 0, wages: 44000, interest: 40, otherIncome: 0, taxYear: 2025,
    scenario: 'Single filer in Maryland who works in Pennsylvania. County and nonresident questions.',
    taxpayer: { ssn: '900-70-0501', age: 31 },
    dependentList: [],
    address: { street: '5 Practice Place', city: 'Baltimore', state: 'MD', zipCode: '21201', county: 'baltimore_city' },
  },
  {
    id: 'practice-2026-family-two-children',
    firstName: 'Morgan', lastName: 'Practice-Newyear', state: 'NC', filingStatus: 'married_joint',
    dependents: 2, wages: 41000, interest: 80, otherIncome: 0, taxYear: 2026,
    scenario: 'Tax year 2026. Married couple with two children in North Carolina. Part of the credits would be paid out.',
    taxpayer: { ssn: '900-70-0601', age: 36 },
    spouse: { firstName: 'Taylor', lastName: 'Practice-Newyear', ssn: '900-70-0602', age: 35 },
    dependentList: [
      { firstName: 'Avery', lastName: 'Practice-Newyear', ssn: '900-70-0603', age: 10, relationship: 'child' },
      { firstName: 'Rowan', lastName: 'Practice-Newyear', ssn: '900-70-0604', age: 4, relationship: 'child' },
    ],
    address: { street: '6 Practice Circle', city: 'Raleigh', state: 'NC', zipCode: '27601' },
  },
  {
    id: 'practice-2026-single-wages',
    firstName: 'Drew', lastName: 'Practice-Worker', state: 'PA', filingStatus: 'single',
    dependents: 0, wages: 36000, interest: 0, otherIncome: 0, taxYear: 2026,
    scenario: 'Tax year 2026. Single filer with one W-2 in Pennsylvania. No credit is paid out.',
    taxpayer: { ssn: '900-70-0701', age: 44 },
    dependentList: [],
    address: { street: '7 Practice Drive', city: 'Pittsburgh', state: 'PA', zipCode: '15222' },
  },
  {
    id: 'practice-2026-retiree-pension',
    firstName: 'Lee', lastName: 'Practice-Senior', state: 'NM', filingStatus: 'single',
    dependents: 0, wages: 0, interest: 600, otherIncome: 27000, taxYear: 2026,
    scenario: 'Tax year 2026. Retiree aged 70 with a pension in New Mexico. The senior deduction applies.',
    taxpayer: { ssn: '900-70-0801', age: 70 },
    dependentList: [],
    address: { street: '8 Practice Loop', city: 'Santa Fe', state: 'NM', zipCode: '87501' },
  },
  {
    id: 'practice-joint-ready-to-sign',
    firstName: 'Jamie', lastName: 'Practice-Couple', state: 'PA', filingStatus: 'married_joint',
    dependents: 0, wages: 46000, interest: 50, otherIncome: 0, taxYear: 2025,
    scenario: 'Married couple in Pennsylvania with a reviewed return ready for both spouses to sign Form 8879.',
    taxpayer: { ssn: '900-70-0901', age: 38 },
    spouse: { firstName: 'Dana', lastName: 'Practice-Couple', ssn: '900-70-0902', age: 37 },
    dependentList: [],
    address: { street: '9 Practice Avenue', city: 'Philadelphia', state: 'PA', zipCode: '19107' },
  },
];

export function practiceIntakeRows(tenantId: string, taxpayerUserId: string, preparerUserId: string) {
  return PRACTICE_HOUSEHOLDS.map(h => ({
    id: h.id,
    tenantId,
    taxpayerUserId,
    assignedVolunteerId: preparerUserId,
    taxYear: h.taxYear,
    retentionCategory: 'tax_7yr',
    retentionDeadline: computeRetentionDeadline('tax_7yr'),
    primaryFirstName: h.firstName,
    primaryLastName: h.lastName,
    maritalStatusDec31: h.filingStatus,
    metadata: {
      practice: true,
      scenario: h.scenario,
      state: h.state,
      dependents: h.dependents,
      income: { wages: h.wages, interest: h.interest, otherIncome: h.otherIncome },
      prefill: { taxpayer: h.taxpayer, spouse: h.spouse ?? null, dependents: h.dependentList, address: h.address },
    },
  }));
}

type SeedDatabase = {
  insert: (table: typeof vitaIntakeSessions) => {
    values: (rows: ReturnType<typeof practiceIntakeRows>) => { onConflictDoNothing: () => Promise<unknown> };
  };
};

export async function seedPracticeHouseholds(
  database: SeedDatabase,
  tenantId: string,
  taxpayerUserId: string,
  preparerUserId: string,
): Promise<void> {
  await database
    .insert(vitaIntakeSessions)
    .values(practiceIntakeRows(tenantId, taxpayerUserId, preparerUserId))
    .onConflictDoNothing();
}
