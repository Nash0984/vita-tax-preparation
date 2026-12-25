export interface SourceMigration {
  id: string;
  checksum: string;
}

export interface AppliedMigrationRecord {
  migration_id: string;
  checksum: string;
}

/**
 * Require database history to be an exact, ordered prefix of checked-in SQL.
 * A matching schema or a marker string is not evidence that the source ran.
 */
export function validateAppliedMigrationPrefix(
  product: string,
  sourceMigrations: readonly SourceMigration[],
  appliedRows: readonly AppliedMigrationRecord[],
): string[] {
  if (appliedRows.length === 0) {
    throw new Error(`Refusing migration: ${product} history is empty`);
  }
  if (appliedRows.length > sourceMigrations.length) {
    throw new Error(
      `Refusing migration: ${product} history contains more rows than current SQL`,
    );
  }

  const sourceIndex = new Map(
    sourceMigrations.map((migration, index) => [migration.id, index]),
  );
  for (const [index, row] of appliedRows.entries()) {
    const migrationIndex = sourceIndex.get(row.migration_id);
    if (migrationIndex === undefined) {
      throw new Error(
        `Refusing migration: unknown ${product} history row ${row.migration_id}`,
      );
    }
    const expected = sourceMigrations[index];
    if (migrationIndex !== index || expected?.id !== row.migration_id) {
      throw new Error(
        `Refusing migration: ${product} history is not the current ordered migration prefix at ${row.migration_id}`,
      );
    }
    if (!/^[a-f0-9]{64}$/.test(row.checksum) || row.checksum !== expected.checksum) {
      throw new Error(
        `Refusing migration: ${product} ${row.migration_id} checksum does not exactly match checked-in SQL`,
      );
    }
  }
  return appliedRows.map((row) => row.migration_id);
}