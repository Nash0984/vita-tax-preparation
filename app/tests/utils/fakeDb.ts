/**
 * In-memory fake of the drizzle `db` used by the standalone VITA services.
 *
 * It supports the subset of the drizzle query API the services actually use:
 *   db.select().from(t).where(pred).orderBy(...).limit(n)
 *   db.insert(t).values(v | v[]).returning()
 *   db.update(t).set(v).where(pred).returning()
 *   db.delete(t).where(pred)
 *
 * To make predicates interpretable, tests mock `drizzle-orm`'s operators with
 * `makeDrizzleOperatorMocks()` so `eq/and/isNull/lte/asc/desc` return plain
 * descriptors this fake understands. `pgTable`/column builders remain the real
 * implementation (the schema keeps working).
 *
 * Column defaults ($defaultFn) and notNull/default values are applied on insert
 * so ids/timestamps behave like the real DB.
 */

import { getTableName } from 'drizzle-orm';
import type { OperatorDescriptor, SortDescriptor } from './drizzleOperators';

export { makeDrizzleOperatorMocks } from './drizzleOperators';
export type { OperatorDescriptor, SortDescriptor } from './drizzleOperators';

type Row = Record<string, any>;
type Predicate = (row: Row) => boolean;
interface SortSpec {
  column: string;
  dir: 'asc' | 'desc';
}

// ---- Column metadata helpers ---------------------------------------------

/** Map a drizzle table's JS insert keys -> db column names + default fns. */
function tableColumns(
  table: any,
): Array<{ jsKey: string; dbName: string; col: any }> {
  const out: Array<{ jsKey: string; dbName: string; col: any }> = [];
  for (const key of Object.keys(table)) {
    const col = table[key];
    if (
      col &&
      typeof col === 'object' &&
      typeof col.name === 'string' &&
      'columnType' in col
    ) {
      out.push({ jsKey: key, dbName: col.name, col });
    }
  }
  return out;
}

function isSerial(col: any): boolean {
  const t = String(col?.columnType || '');
  return /serial/i.test(t);
}

function applyDefaults(table: any, values: Row, nextSeq: () => number): Row {
  const cols = tableColumns(table);
  const row: Row = {};
  // Start from provided values keyed by JS key.
  for (const { jsKey, dbName } of cols) {
    if (jsKey in values) {
      row[dbName] = (values as any)[jsKey];
    }
  }
  // Also allow raw db-name keys passed directly. A known JS key was already
  // mapped above; copying it again would shadow later updates on read.
  const jsKeys = new Set(cols.map((c) => c.jsKey));
  for (const k of Object.keys(values)) {
    if (!(k in row) && !jsKeys.has(k)) row[k] = (values as any)[k];
  }
  // Apply defaults for missing columns.
  for (const { dbName, col } of cols) {
    if (row[dbName] === undefined) {
      if (isSerial(col)) {
        row[dbName] = nextSeq();
      } else if (typeof col.defaultFn === 'function') {
        row[dbName] = col.defaultFn();
      } else if (col.default !== undefined) {
        row[dbName] = col.default;
      } else if (col.notNull && col.hasDefault) {
        row[dbName] = null;
      } else {
        row[dbName] = null;
      }
    }
  }
  return row;
}

/** Map a set() payload (JS keys) to db-name keys. */
function mapUpdateKeys(table: any, values: Row): Row {
  const cols = tableColumns(table);
  const byJs = new Map(cols.map((c) => [c.jsKey, c.dbName]));
  const out: Row = {};
  for (const k of Object.keys(values)) {
    out[byJs.get(k) ?? k] = (values as any)[k];
  }
  return out;
}

/**
 * Map an internally-stored row (db-name keys) to the JS-key shape drizzle
 * returns to callers. Unknown keys are passed through.
 */
function toJs(table: any, row: Row): Row {
  const cols = tableColumns(table);
  const byDb = new Map(cols.map((c) => [c.dbName, c.jsKey]));
  const out: Row = {};
  for (const k of Object.keys(row)) {
    out[byDb.get(k) ?? k] = row[k];
  }
  return out;
}

// ---- Fake DB --------------------------------------------------------------

export class FakeDb {
  tables = new Map<string, Row[]>();
  private seqCounters = new Map<string, number>();

  private store(table: any): Row[] {
    const name = getTableName(table);
    if (!this.tables.has(name)) this.tables.set(name, []);
    return this.tables.get(name)!;
  }

  private nextSeq(table: any): number {
    const name = getTableName(table);
    const next = (this.seqCounters.get(name) ?? 0) + 1;
    this.seqCounters.set(name, next);
    return next;
  }

  /** Direct row access for assertions. */
  rows(table: any): Row[] {
    return this.store(table);
  }

  reset(): void {
    this.tables.clear();
    this.seqCounters.clear();
  }

  /**
   * Minimal `execute` shim so code paths that issue raw SQL (e.g. advisory
   * locks) don't crash. It is a no-op — serialization in tests is provided by
   * the in-process per-tenant mutex in recordAudit, not by DB locks.
   */
  async execute(_query?: unknown): Promise<{ rows: never[] }> {
    return { rows: [] };
  }

  select(_fields?: any) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    let tableRef: any;
    let predicate: Predicate | null = null;
    let sorts: SortSpec[] = [];
    let lim: number | null = null;

    const run = (): Row[] => {
      let result = self.store(tableRef).slice();
      if (predicate) result = result.filter(predicate);
      for (let i = sorts.length - 1; i >= 0; i--) {
        const s = sorts[i];
        result.sort((a, b) => {
          const av = a[s.column];
          const bv = b[s.column];
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return s.dir === 'asc' ? cmp : -cmp;
        });
      }
      if (lim != null) result = result.slice(0, lim);
      // Return JS-keyed clones (drizzle maps db columns -> JS keys).
      return result.map((r) => toJs(tableRef, r));
    };

    const builder: any = {
      from(table: any) {
        tableRef = table;
        return builder;
      },
      where(pred: OperatorDescriptor | undefined) {
        predicate = pred ? pred.test : null;
        return builder;
      },
      orderBy(...specs: SortDescriptor[]) {
        sorts = specs.map((s) => ({ column: s.column, dir: s.dir }));
        return builder;
      },
      limit(n: number) {
        lim = n;
        return builder;
      },
      for(_mode?: string) {
        return builder;
      },
      then(resolve: (v: Row[]) => any, reject?: (e: any) => any) {
        try {
          return Promise.resolve(run()).then(resolve, reject);
        } catch (e) {
          return reject ? reject(e) : Promise.reject(e);
        }
      },
    };
    return builder;
  }

  insert(table: any) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    let inserted: Row[] = [];
    const builder: any = {
      values(vals: Row | Row[]) {
        const arr = Array.isArray(vals) ? vals : [vals];
        inserted = arr.map((v) =>
          applyDefaults(table, v, () => self.nextSeq(table)),
        );
        self.store(table).push(...inserted);
        return builder;
      },
      returning() {
        return Promise.resolve(inserted.map((r) => toJs(table, r)));
      },
      then(resolve: (v: any) => any, reject?: (e: any) => any) {
        return Promise.resolve(inserted.map((r) => toJs(table, r))).then(
          resolve,
          reject,
        );
      },
    };
    return builder;
  }

  update(table: any) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    let setValues: Row = {};
    let predicate: Predicate | null = null;
    const apply = (): Row[] => {
      const store = self.store(table);
      const changed: Row[] = [];
      for (const row of store) {
        if (!predicate || predicate(row)) {
          Object.assign(row, mapUpdateKeys(table, setValues));
          changed.push(row);
        }
      }
      return changed.map((r) => toJs(table, r));
    };
    const builder: any = {
      set(vals: Row) {
        setValues = vals;
        return builder;
      },
      where(pred: OperatorDescriptor | undefined) {
        predicate = pred ? pred.test : null;
        return builder;
      },
      returning() {
        return Promise.resolve(apply());
      },
      then(resolve: (v: any) => any, reject?: (e: any) => any) {
        return Promise.resolve(apply()).then(resolve, reject);
      },
    };
    return builder;
  }

  delete(table: any) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    let predicate: Predicate | null = null;
    const apply = (): Row[] => {
      const store = self.store(table);
      const removed: Row[] = [];
      for (let i = store.length - 1; i >= 0; i--) {
        if (!predicate || predicate(store[i])) {
          removed.push(store[i]);
          store.splice(i, 1);
        }
      }
      return removed;
    };
    const builder: any = {
      where(pred: OperatorDescriptor | undefined) {
        predicate = pred ? pred.test : null;
        return builder;
      },
      then(resolve: (v: any) => any, reject?: (e: any) => any) {
        return Promise.resolve(apply()).then(resolve, reject);
      },
    };
    return builder;
  }
}

export const fakeDb = new FakeDb();
