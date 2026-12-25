/**
 * Made-up households for the demo. Every name starts with "Practice", no
 * identifier of a real person appears, and the states are spread over several
 * jurisdictions with Maryland as one of them. Rows are seeded under the demo
 * tenant only, assigned to the demo preparer, with fixed ids so a second seed
 * changes nothing.
 */
import { vitaIntakeSessions } from '@shared/schema';
import { computeRetentionDeadline } from '../../compliance/retention.service';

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
  taxYear: 2025;
  scenario: string;
};

export const PRACTICE_HOUSEHOLDS: readonly PracticeHousehold[] = [
  {
    id: 'practice-single-wages',
    firstName: 'Pat', lastName: 'Practice-Single', state: 'PA', filingStatus: 'single',
    dependents: 0, wages: 38000, interest: 0, otherIncome: 0, taxYear: 2025,
    scenario: 'Single filer with one W-2 in Pennsylvania. Federal estimate and PA-40.',
  },
  {
    id: 'practice-family-two-children',
    firstName: 'Jordan', lastName: 'Practice-Family', state: 'OH', filingStatus: 'married_joint',
    dependents: 2, wages: 52000, interest: 120, otherIncome: 0, taxYear: 2025,
    scenario: 'Married couple with two children in Ohio. Earned income credit and child tax credit.',
  },
  {
    id: 'practice-parent-one-child',
    firstName: 'Casey', lastName: 'Practice-Parent', state: 'VA', filingStatus: 'head_of_household',
    dependents: 1, wages: 31000, interest: 0, otherIncome: 0, taxYear: 2025,
    scenario: 'Head of household with one child in Virginia.',
  },
  {
    id: 'practice-retiree-pension',
    firstName: 'Riley', lastName: 'Practice-Retired', state: 'DE', filingStatus: 'single',
    dependents: 0, wages: 0, interest: 900, otherIncome: 21000, taxYear: 2025,
    scenario: 'Retiree with a pension and interest in Delaware.',
  },
  {
    id: 'practice-border-commuter',
    firstName: 'Sam', lastName: 'Practice-Commuter', state: 'MD', filingStatus: 'single',
    dependents: 0, wages: 44000, interest: 40, otherIncome: 0, taxYear: 2025,
    scenario: 'Single filer in Maryland who works in Pennsylvania. County and nonresident questions.',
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
