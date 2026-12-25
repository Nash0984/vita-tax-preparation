/**
 * Drizzle operator mocks that return plain, interpretable predicate/sort
 * descriptors understood by the in-memory FakeDb. `pgTable`/column builders and
 * `getTableName` are kept as the real implementation (via the actual spread).
 *
 * This module intentionally has NO top-level `import` of drizzle-orm so it can be
 * imported inside a hoisted `vi.mock('drizzle-orm', ...)` factory without a
 * circular-initialization error.
 */

export interface OperatorDescriptor {
  __op: true;
  test: (row: Record<string, any>) => boolean;
}
export interface SortDescriptor {
  __sort: true;
  column: string;
  dir: 'asc' | 'desc';
}

function colName(col: any): string {
  return col?.name ?? String(col);
}

export function makeDrizzleOperatorMocks(actual: Record<string, any>) {
  return {
    ...actual,
    eq: (col: any, val: any): OperatorDescriptor => ({
      __op: true,
      test: (row) => row[colName(col)] === val,
    }),
    inArray: (col: any, values: any[]): OperatorDescriptor => ({
      __op: true,
      test: (row) => values.includes(row[colName(col)]),
    }),
    ne: (col: any, val: any): OperatorDescriptor => ({
      __op: true,
      test: (row) => row[colName(col)] !== val,
    }),
    and: (
      ...preds: (OperatorDescriptor | undefined)[]
    ): OperatorDescriptor => ({
      __op: true,
      test: (row) =>
        preds.filter(Boolean).every((p) => (p as OperatorDescriptor).test(row)),
    }),
    or: (...preds: (OperatorDescriptor | undefined)[]): OperatorDescriptor => ({
      __op: true,
      test: (row) =>
        preds.filter(Boolean).some((p) => (p as OperatorDescriptor).test(row)),
    }),
    isNull: (col: any): OperatorDescriptor => ({
      __op: true,
      test: (row) =>
        row[colName(col)] === null || row[colName(col)] === undefined,
    }),
    isNotNull: (col: any): OperatorDescriptor => ({
      __op: true,
      test: (row) =>
        row[colName(col)] !== null && row[colName(col)] !== undefined,
    }),
    lte: (col: any, val: any): OperatorDescriptor => ({
      __op: true,
      test: (row) => row[colName(col)] != null && row[colName(col)] <= val,
    }),
    gte: (col: any, val: any): OperatorDescriptor => ({
      __op: true,
      test: (row) => row[colName(col)] != null && row[colName(col)] >= val,
    }),
    lt: (col: any, val: any): OperatorDescriptor => ({
      __op: true,
      test: (row) => row[colName(col)] != null && row[colName(col)] < val,
    }),
    gt: (col: any, val: any): OperatorDescriptor => ({
      __op: true,
      test: (row) => row[colName(col)] != null && row[colName(col)] > val,
    }),
    asc: (col: any): SortDescriptor => ({
      __sort: true,
      column: colName(col),
      dir: 'asc',
    }),
    desc: (col: any): SortDescriptor => ({
      __sort: true,
      column: colName(col),
      dir: 'desc',
    }),
  };
}
