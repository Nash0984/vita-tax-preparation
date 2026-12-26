import { describe, expect, it } from 'vitest';
import { createVitaPoolConfig } from '../../server/platform/databaseConfig';
import { isPrivateNetworkHost, ownerConnection } from '../../server/platform/privateNetworkDatabase';

const RENDER_HOST = 'dpg-d5abc123xyz-a';
const RAILWAY_HOST = 'postgres.railway.internal';
const PRIVATE_HOSTS = [RENDER_HOST, RAILWAY_HOST];
const base = {
  JAWN_VITA_EFILE_DIY_DB_PORT: '5432',
  JAWN_VITA_EFILE_DIY_DB_NAME: 'jawn_vita_efile_diy',
  JAWN_VITA_EFILE_DIY_DB_USER: 'jawn_vita_efile_diy_runtime',
  JAWN_VITA_EFILE_DIY_DB_PASSWORD: 'generated-password-0123456789abcdef',
};

describe('isPrivateNetworkHost', () => {
  it('matches Render and Railway private-network database hosts only', () => {
    expect(isPrivateNetworkHost('dpg-d5abc123xyz-a')).toBe(true);
    expect(isPrivateNetworkHost('DPG-D5ABC123XYZ-A')).toBe(true);
    for (const host of [RAILWAY_HOST, 'Postgres-ab12.railway.internal']) expect(isPrivateNetworkHost(host), host).toBe(true);
    for (const other of [
      'dpg-d5abc123xyz-a.virginia-postgres.render.com', // the external address
      'dpg-d5abc123xyz-a.evil.example',
      'db.example',
      'localhost',
      'ep-cool-123.us-east-1.aws.neon.tech',
      'xdpg-d5abc123xyz-a',
      'dpg--a',
      'railway.internal',
      '.railway.internal',
      '-postgres.railway.internal',
      'a.postgres.railway.internal',
      'postgres.railway.internal.',
      'postgres.railway.internal.evil.example',
      'postgres.railway.internal\n',
      'postgresxrailway.internal',
      'postgres.internal',
      'monorail.proxy.rlwy.net', // Railway's public address
      'vita-demo.up.railway.app',
    ]) {
      expect(isPrivateNetworkHost(other), other).toBe(false);
    }
  });
});

describe('runtime connection encryption', () => {
  it.each(PRIVATE_HOSTS)('encrypts without certificate checks for %s, by default', host => {
    const config = createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host });
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
  });

  it.each(PRIVATE_HOSTS)('accepts an explicit "require" for %s', host => {
    const config = createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host, JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'require' });
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('keeps verify-full for every other remote host, and refuses "require" there', () => {
    for (const host of ['db.example', 'ep-cool-123.us-east-1.aws.neon.tech', `${RENDER_HOST}.virginia-postgres.render.com`, 'monorail.proxy.rlwy.net', `${RAILWAY_HOST}.evil.example`]) {
      expect(createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host }).ssl).toEqual({ rejectUnauthorized: true });
      expect(() => createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host, JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'require' })).toThrow(/verify-full/);
    }
  });

  it('still allows disable only for a local host', () => {
    expect(createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: '127.0.0.1' }).ssl).toBe(false);
    for (const host of PRIVATE_HOSTS) {
      expect(() => createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host, JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'disable' })).toThrow();
    }
  });
});

describe('ownerConnection', () => {
  const url = (host: string, db = 'jawn_vita_efile_diy_a1b2', query = '') => `postgresql://owner:pw@${host}:5432/${db}${query}`;

  it('forces the product database name and keeps the original for the maintenance step', () => {
    const owner = ownerConnection(url(RENDER_HOST));
    expect(new URL(owner.connectionString).pathname).toBe('/jawn_vita_efile_diy');
    expect(new URL(owner.originalConnectionString).pathname).toBe('/jawn_vita_efile_diy_a1b2');
    expect(owner.originalDatabase).toBe('jawn_vita_efile_diy_a1b2');
  });

  it.each(PRIVATE_HOSTS)('uses encryption without certificate checks for %s, and drops sslmode from the address', host => {
    const owner = ownerConnection(url(host, 'jawn_vita_efile_diy', '?sslmode=verify-full'));
    expect(owner.ssl).toEqual({ rejectUnauthorized: false });
    expect(owner.connectionString).not.toMatch(/sslmode/);
    expect(owner.originalConnectionString).not.toMatch(/sslmode/);
  });

  it('leaves every other host as given, with its sslmode', () => {
    const owner = ownerConnection(url('ep-cool-123.us-east-1.aws.neon.tech', 'jawn_vita_efile_diy', '?sslmode=verify-full'));
    expect(owner.ssl).toBeUndefined();
    expect(owner.connectionString).toContain('sslmode=verify-full');
  });

  it('refuses a value that is not a PostgreSQL address', () => {
    expect(() => ownerConnection('not a url')).toThrow();
  });
});
