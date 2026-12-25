import { and, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import {
  taxScreenerAuthorityPublications,
} from '@shared/schema';
import {
  TAX_SCREENER_PARAMS_CONTRACT_VERSION,
  type TaxScreenerAuthoritySnapshot,
  type TaxScreenerParamsRequest,
  TaxScreenerAuthorityUnavailableError,
} from './taxScreenerParams.service';
import { db, getCurrentTenantId } from '../platform/db';

export interface TaxScreenerAuthorityPublicationRow {
  contractVersion: string;
  taxYear: number;
  status?: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  authorityRevision: string;
  authorityDigest: string;
  sourceLocator: string;
  sourceRevision: string;
  snapshot: unknown;
}

export interface TaxScreenerAuthorityReader {
  read(
    request: TaxScreenerParamsRequest,
    tenantId: string,
  ): Promise<TaxScreenerAuthoritySnapshot | null>;
}

export function assertTaxScreenerTenant(
  requestedTenantId: string,
  currentTenantId: string | undefined = getCurrentTenantId(),
): void {
  if (!requestedTenantId || !currentTenantId || requestedTenantId !== currentTenantId) {
    fail('Tenant-scoped VITA authority context is unavailable.');
  }
}

function fail(message: string): never {
  throw new TaxScreenerAuthorityUnavailableError(message);
}

function objectValue(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`Published tax-screener authority has an invalid ${field}.`);
  }
  return value as Record<string, unknown>;
}

function assertProvenance(
  snapshot: TaxScreenerAuthoritySnapshot,
  publication: TaxScreenerAuthorityPublicationRow,
): void {
  if (
    snapshot.contractVersion !== TAX_SCREENER_PARAMS_CONTRACT_VERSION ||
    snapshot.taxYear !== publication.taxYear
  ) {
    fail('Published tax-screener authority contract metadata does not match its row.');
  }
  const parameters: unknown[] = [
    ...Object.values(snapshot.fplBySize),
    snapshot.fplAdditionalPerson,
    ...Object.values(snapshot.eitcRates),
    snapshot.eitcIncomeLimit,
    ...Object.values(snapshot.jurisdictionEitcPctByState),
  ];
  for (const parameter of parameters) {
    const evidence = objectValue(parameter, 'parameter');
    const evidenceFields = objectValue(evidence.evidence, 'parameter evidence');
    if (
      evidenceFields.authorityRevision !== publication.authorityRevision ||
      evidenceFields.authorityDigest !== publication.authorityDigest ||
      evidenceFields.sourceLocator !== publication.sourceLocator ||
      evidenceFields.sourceRevision !== publication.sourceRevision
    ) {
      fail('Published tax-screener authority provenance does not match its row.');
    }
  }
}

export function snapshotFromPublicationRow(
  row: TaxScreenerAuthorityPublicationRow,
  request: TaxScreenerParamsRequest,
): TaxScreenerAuthoritySnapshot {
  if (row.status && row.status !== 'published') {
    fail('Tax-screener authority publication is not approved.');
  }
  const asOf = request.asOf ?? new Date();
  if (asOf < row.effectiveFrom || (row.effectiveTo && asOf > row.effectiveTo)) {
    fail('Tax-screener authority publication is not effective for this request.');
  }
  const snapshot = objectValue(row.snapshot, 'snapshot') as unknown as TaxScreenerAuthoritySnapshot;
  assertProvenance(snapshot, row);
  const parameters: unknown[] = [
    ...Object.values(snapshot.fplBySize),
    snapshot.fplAdditionalPerson,
    ...Object.values(snapshot.eitcRates),
    snapshot.eitcIncomeLimit,
    ...Object.values(snapshot.jurisdictionEitcPctByState),
  ];
  for (const parameter of parameters) {
    const evidence = objectValue(objectValue(parameter, 'parameter').evidence, 'parameter evidence');
    if (
      evidence.effectiveFrom !== row.effectiveFrom.toISOString() ||
      evidence.effectiveTo !== (row.effectiveTo?.toISOString() ?? null)
    ) {
      fail('Published tax-screener effective provenance does not match its row.');
    }
  }
  return snapshot;
}

export const databaseTaxScreenerAuthorityReader: TaxScreenerAuthorityReader = {
  async read(request, tenantId) {
    assertTaxScreenerTenant(tenantId);
    const asOf = request.asOf ?? new Date();
    const rows = await db
      .select({
        contractVersion: taxScreenerAuthorityPublications.contractVersion,
        taxYear: taxScreenerAuthorityPublications.taxYear,
        status: taxScreenerAuthorityPublications.status,
        effectiveFrom: taxScreenerAuthorityPublications.effectiveFrom,
        effectiveTo: taxScreenerAuthorityPublications.effectiveTo,
        authorityRevision: taxScreenerAuthorityPublications.authorityRevision,
        authorityDigest: taxScreenerAuthorityPublications.authorityDigest,
        sourceLocator: taxScreenerAuthorityPublications.sourceLocator,
        sourceRevision: taxScreenerAuthorityPublications.sourceRevision,
        snapshot: taxScreenerAuthorityPublications.snapshot,
      })
      .from(taxScreenerAuthorityPublications)
      .where(
        and(
          eq(taxScreenerAuthorityPublications.tenantId, tenantId),
          eq(taxScreenerAuthorityPublications.contractVersion, TAX_SCREENER_PARAMS_CONTRACT_VERSION),
          eq(taxScreenerAuthorityPublications.taxYear, request.taxYear),
          eq(taxScreenerAuthorityPublications.status, 'published'),
          lte(taxScreenerAuthorityPublications.effectiveFrom, asOf),
          or(
            isNull(taxScreenerAuthorityPublications.effectiveTo),
            gte(taxScreenerAuthorityPublications.effectiveTo, asOf),
          ),
        ),
      )
      .orderBy(desc(taxScreenerAuthorityPublications.effectiveFrom));
    if (rows.length > 1) {
      fail('Multiple effective tax-screener authority publications match this request.');
    }
    const row = rows[0];
    if (!row) return null;
    return snapshotFromPublicationRow(row, request);
  },
};