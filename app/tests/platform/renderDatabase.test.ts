import { describe, expect, it } from 'vitest';
import { createVitaPoolConfig } from '../../server/platform/databaseConfig';
import { isRenderInternalHost, ownerConnection } from '../../server/platform/renderDatabase';

const RENDER_HOST = 'dpg-d5abc123xyz-a';
const base = {
  JAWN_VITA_EFILE_DIY_DB_PORT: '5432',
  JAWN_VITA_EFILE_DIY_DB_NAME: 'jawn_vita_efile_diy',
  JAWN_VITA_EFILE_DIY_DB_USER: 'jawn_vita_efile_diy_runtime',
  JAWN_VITA_EFILE_DIY_DB_PASSWORD: 'generated-password-0123456789abcdef',
};

describe('isRenderInternalHost', () => {
  it('matches Render private-network database hosts only', () => {
    expect(isRenderInternalHost('dpg-d5abc123xyz-a')).toBe(true);
    expect(isRenderInternalHost('DPG-D5ABC123XYZ-A')).toBe(true);
    for (const other of [
      'dpg-d5abc123xyz-a.virginia-postgres.render.com', // the external address
      'dpg-d5abc123xyz-a.evil.example',
      'db.example',
      'localhost',
      'ep-cool-123.us-east-1.aws.neon.tech',
      'xdpg-d5abc123xyz-a',
      'dpg--a',
    ]) {
      expect(isRenderInternalHost(other), other).toBe(false);
    }
  });
});

describe('runtime connection encryption', () => {
  it('encrypts without certificate checks for a Render internal host, by default', () => {
    const config = createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: RENDER_HOST });
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('accepts an explicit "require" for a Render internal host', () => {
    const config = createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: RENDER_HOST, JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'require' });
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('keeps verify-full for every other remote host, and refuses "require" there', () => {
    for (const host of ['db.example', 'ep-cool-123.us-east-1.aws.neon.tech', `${RENDER_HOST}.virginia-postgres.render.com`]) {
      expect(createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host }).ssl).toEqual({ rejectUnauthorized: true });
      expect(() => createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: host, JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'require' })).toThrow(/verify-full/);
    }
  });

  it('still allows disable only for a local host', () => {
    expect(createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: '127.0.0.1' }).ssl).toBe(false);
    expect(() => createVitaPoolConfig({ ...base, JAWN_VITA_EFILE_DIY_DB_HOST: RENDER_HOST, JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'disable' })).toThrow();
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

  it('uses encryption without certificate checks for a Render internal host, and drops sslmode from the address', () => {
    const owner = ownerConnection(url(RENDER_HOST, 'jawn_vita_efile_diy', '?sslmode=verify-full'));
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
