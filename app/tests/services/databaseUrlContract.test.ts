import {randomUUID} from 'node:crypto';
import {afterEach, describe, expect, it, vi} from 'vitest';
import pg from 'pg';
import {
  assertVitaMigrationIdentity,
  validateVitaMigrationUrl,
  VITA_DATABASE_NAME,
  VITA_RUNTIME_ROLE,
} from '../../server/databaseUrlContract';
import {createVitaPoolConfig} from '../../server/platform/databaseConfig';

const runtimeEnvironment = {
  JAWN_VITA_EFILE_DIY_DB_HOST: 'db.example',
  JAWN_VITA_EFILE_DIY_DB_PORT: '5432',
  JAWN_VITA_EFILE_DIY_DB_NAME: VITA_DATABASE_NAME,
  JAWN_VITA_EFILE_DIY_DB_USER: VITA_RUNTIME_ROLE,
  JAWN_VITA_EFILE_DIY_DB_PASSWORD: 'owner chosen password',
};

afterEach(() => vi.unstubAllEnvs());

describe('jawn_vita_efile_diy PostgreSQL connection contract', () => {
  it('builds a connection from separate product endpoint and identity settings', () => {
    const config = createVitaPoolConfig(runtimeEnvironment);
    const client = new pg.Client(config);

    expect(client.user).toBe(VITA_RUNTIME_ROLE);
    expect(client.password).toBe(runtimeEnvironment.JAWN_VITA_EFILE_DIY_DB_PASSWORD);
    expect(client.database).toBe(VITA_DATABASE_NAME);
    expect(client.host).toBe('db.example');
    expect(client.port).toBe(5432);
    expect(config.ssl).toEqual({rejectUnauthorized: true});
    expect(config.connectionString).toBeUndefined();
    expect(config.options).toBe(
      '-c search_path=jawn_vita_efile_diy,pg_catalog',
    );
  });

  it('accepts owner-chosen password characters without URI formatting', () => {
    const password = 'spaces @:/?#% café 🧪';
    const client = new pg.Client(
      createVitaPoolConfig({
        ...runtimeEnvironment,
        JAWN_VITA_EFILE_DIY_DB_PASSWORD: password,
      }),
    );
    expect(client.password).toBe(password);
  });

  it('requires all connection settings and exact runtime identity', () => {
    expect(() => createVitaPoolConfig({})).toThrow(
      /JAWN_VITA_EFILE_DIY_DB_HOST is required/,
    );
    for (const [name, value] of [
      ['JAWN_VITA_EFILE_DIY_DB_NAME', 'other'],
      ['JAWN_VITA_EFILE_DIY_DB_USER', 'postgres'],
      ['JAWN_VITA_EFILE_DIY_DB_PASSWORD', ''],
    ] as const) {
      expect(() =>
        createVitaPoolConfig({...runtimeEnvironment, [name]: value}),
      ).toThrow();
    }
  });

  it.each(['0', '65536', 'not-a-port', '5432x'])(
    'rejects invalid runtime port %s',
    port => {
      expect(() =>
        createVitaPoolConfig({
          ...runtimeEnvironment,
          JAWN_VITA_EFILE_DIY_DB_PORT: port,
        }),
      ).toThrow(/JAWN_VITA_EFILE_DIY_DB_PORT.*port between 1 and 65535/);
    },
  );

  it.each(['db.example/path', 'db.example?role=other', 'bad host'])(
    'rejects host values that contain URL syntax or whitespace: %s',
    host => {
      expect(() =>
        createVitaPoolConfig({
          ...runtimeEnvironment,
          JAWN_VITA_EFILE_DIY_DB_HOST: host,
        }),
      ).toThrow(
        /JAWN_VITA_EFILE_DIY_DB_HOST (contains invalid characters|must be a hostname or IP address)/,
      );
    },
  );

  it('allows plaintext only for local PostgreSQL and rejects secret NUL bytes', () => {
    expect(() =>
      createVitaPoolConfig({
        ...runtimeEnvironment,
        JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'disable',
      }),
    ).toThrow(/disable is allowed only for a local PostgreSQL host/);
    expect(() =>
      createVitaPoolConfig({
        ...runtimeEnvironment,
        JAWN_VITA_EFILE_DIY_DB_PASSWORD: 'bad\u0000password',
      }),
    ).toThrow(/JAWN_VITA_EFILE_DIY_DB_PASSWORD is required and must be valid/);
  });

  it('uses local plaintext only when the endpoint is explicitly local', () => {
    const config = createVitaPoolConfig({
      ...runtimeEnvironment,
      JAWN_VITA_EFILE_DIY_DB_HOST: '127.0.0.1',
    });
    expect(config.ssl).toBe(false);
  });

  it('does not inherit conflicting libpq environment settings', () => {
    const config = createVitaPoolConfig(runtimeEnvironment);
    for (const [key, value] of Object.entries({
      PGHOST: 'other.example',
      PGPORT: '6543',
      PGDATABASE: 'other',
      PGUSER: 'admin',
      ['PG' + 'PASSWORD']: randomUUID(),
      PGOPTIONS: '-c role=admin',
    })) {
      vi.stubEnv(key, value);
    }
    const client = new pg.Client(config);
    expect(client.host).toBe('db.example');
    expect(client.port).toBe(5432);
    expect(client.user).toBe(VITA_RUNTIME_ROLE);
    expect(client.password).toBe(runtimeEnvironment.JAWN_VITA_EFILE_DIY_DB_PASSWORD);
    expect(client.database).toBe(VITA_DATABASE_NAME);
    expect(config.options).toBe(
      '-c search_path=jawn_vita_efile_diy,pg_catalog',
    );
  });

  it('requires migration authority on the product database, not runtime login', () => {
    expect(
      validateVitaMigrationUrl(
        'postgresql://postgres:secret@localhost/jawn_vita_efile_diy',
      ),
    ).toContain('/jawn_vita_efile_diy');
    expect(() =>
      validateVitaMigrationUrl(
        'postgresql://jawn_vita_efile_diy_runtime:secret@localhost/jawn_vita_efile_diy',
      ),
    ).toThrow(/separate migration-authority login/);
    expect(() =>
      validateVitaMigrationUrl('postgresql://postgres:secret@localhost/other'),
    ).toThrow(/separate migration-authority login/);
    expect(() =>
      validateVitaMigrationUrl(
        'postgresql://postgres:secret@localhost/jawn_vita_efile_diy?database=other',
      ),
    ).toThrow(/must not override connection identity/);
  });

  it.each(['0', '65536', 'not-a-port', ''])(
    'rejects invalid migration ports with an explicit PostgreSQL port error: %s',
    port => {
      expect(() =>
        validateVitaMigrationUrl(
          `postgresql://postgres:secret@localhost:${port}/jawn_vita_efile_diy`,
        ),
      ).toThrow(
        /JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL.*port between 1 and 65535/,
      );
    },
  );

  it('rejects malformed migration URL encoding and fragments', () => {
    expect(() =>
      validateVitaMigrationUrl(
        'postgresql://migration:p%ZZ@localhost/jawn_vita_efile_diy',
      ),
    ).toThrow(/JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL.*invalid URL encoding/);
    expect(() =>
      validateVitaMigrationUrl(
        'postgresql://migration:secret@localhost/jawn_vita_efile_diy#',
      ),
    ).toThrow(
      /JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL.*URL fragment/,
    );
  });

  it('refuses a physically misrouted migration connection before any DDL', () => {
    const expected = {
      database_identity: 'jawn_vita_efile_diy',
      current_role: 'postgres',
      session_role: 'postgres',
    };
    expect(() =>
      assertVitaMigrationIdentity(expected, 'postgres'),
    ).not.toThrow();
    expect(() =>
      assertVitaMigrationIdentity(
        {...expected, database_identity: 'wrong_database'},
        'postgres',
      ),
    ).toThrow(/physical database/);
    expect(() =>
      assertVitaMigrationIdentity(
        {...expected, current_role: 'jawn_vita_efile_diy_runtime'},
        'postgres',
      ),
    ).toThrow(/direct migration login/);
  });
});
