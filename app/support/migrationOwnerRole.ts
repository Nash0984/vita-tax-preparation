export interface MigrationOwnerRoleAttributes {
  rolcanlogin: boolean;
  rolsuper: boolean;
  rolcreatedb: boolean;
  rolcreaterole: boolean;
  rolreplication: boolean;
  rolbypassrls: boolean;
}

export interface MigrationOwnerCatalogClient {
  query: <T extends Record<string, unknown>>(
    text: string,
    values: unknown[],
  ) => Promise<{rows: T[]}>;
}

/** Membership alone is insufficient: PostgreSQL grants SET independently. */
export async function assertMigrationOwnerAccess(
  client: MigrationOwnerCatalogClient,
  roleName: string,
): Promise<void> {
  const {rows} = await client.query<
    MigrationOwnerRoleAttributes & Record<string, unknown> & {
      can_set_migration_role: boolean;
    }
  >(
    `SELECT pg_has_role(session_user, migration_role.oid, 'SET') AS can_set_migration_role,
            migration_role.rolcanlogin, migration_role.rolsuper,
            migration_role.rolcreatedb, migration_role.rolcreaterole,
            migration_role.rolreplication, migration_role.rolbypassrls
       FROM pg_roles AS migration_role WHERE migration_role.rolname=$1`,
    [roleName],
  );
  const role = rows[0];
  if (!role) throw new Error(`Migration owner ${roleName} is not provisioned`);
  if (role.can_set_migration_role !== true) {
    throw new Error(`Migration caller cannot SET ROLE ${roleName}`);
  }
  assertMigrationOwnerRole(role,roleName);
}

/** Schema ownership does not require cluster administration or an RLS bypass. */
export function assertMigrationOwnerRole(
  role: MigrationOwnerRoleAttributes,
  roleName: string,
): void {
  const forbidden = [
    'rolcanlogin',
    'rolsuper',
    'rolcreatedb',
    'rolcreaterole',
    'rolreplication',
    'rolbypassrls',
  ] as const;
  if (forbidden.some((attribute) => role[attribute] !== false)) {
    throw new Error(
      `Migration owner ${roleName} must be NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, and NOBYPASSRLS`,
    );
  }
}
