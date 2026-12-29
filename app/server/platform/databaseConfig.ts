import { isPrivateNetworkHost } from './privateNetworkDatabase';
import type { PoolConfig } from 'pg';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import {
  VITA_DATABASE_NAME,
  VITA_RUNTIME_ROLE,
} from '../databaseUrlContract';

export interface VitaDatabaseEnvironment {
  JAWN_VITA_EFILE_DIY_DB_HOST?: string;
  JAWN_VITA_EFILE_DIY_DB_PORT?: string;
  JAWN_VITA_EFILE_DIY_DB_NAME?: string;
  JAWN_VITA_EFILE_DIY_DB_USER?: string;
  JAWN_VITA_EFILE_DIY_DB_PASSWORD?: string;
  JAWN_VITA_EFILE_DIY_DB_SSL_MODE?: string;
  JAWN_VITA_EFILE_DIY_DB_POOL_MAX?: string;
}

function poolMax(environment: VitaDatabaseEnvironment): number {
  const raw = environment.JAWN_VITA_EFILE_DIY_DB_POOL_MAX?.trim();
  if (!raw) return 20;
  if (!/^\d+$/u.test(raw)) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_POOL_MAX must be an integer between 2 and 100.',
    );
  }
  const parsed = Number(raw);
  return Math.min(100, Math.max(2, parsed));
}

function requiredSetting(
  environment: VitaDatabaseEnvironment,
  name: keyof VitaDatabaseEnvironment,
  allowWhitespace = false,
): string {
  const value = environment[name];
  if (value === undefined || value.length === 0 || value.includes('\0')) {
    throw new Error(`[jawn_vita_efile_diy] ${name} is required and must be valid.`);
  }
  if (!allowWhitespace && (value.trim() !== value || /\s/.test(value))) {
    throw new Error(`[jawn_vita_efile_diy] ${name} contains invalid characters.`);
  }
  return value;
}

function validateHost(host: string): void {
  if (isIP(host)) return;
  if (/[/?#@,\s]/u.test(host)) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_HOST must be a hostname or IP address.',
    );
  }
  const ascii = domainToASCII(host);
  const hostname = ascii.endsWith('.') ? ascii.slice(0, -1) : ascii;
  if (
    !hostname ||
    hostname.length > 253 ||
    !hostname.split('.').every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/iu.test(label),
    )
  ) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_HOST must be a hostname or IP address.',
    );
  }
}

function requiredPort(environment: VitaDatabaseEnvironment): number {
  const value = requiredSetting(environment, 'JAWN_VITA_EFILE_DIY_DB_PORT');
  if (!/^\d+$/u.test(value)) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_PORT must be a PostgreSQL port between 1 and 65535.',
    );
  }
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_PORT must be a PostgreSQL port between 1 and 65535.',
    );
  }
  return port;
}

function isLocalHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

function runtimeSsl(
  environment: VitaDatabaseEnvironment,
  host: string,
): false | { rejectUnauthorized: boolean } {
  const privateNetwork = isPrivateNetworkHost(host);
  const mode =
    environment.JAWN_VITA_EFILE_DIY_DB_SSL_MODE ??
    (isLocalHost(host) ? 'disable' : privateNetwork ? 'require' : 'verify-full');
  if (mode === 'verify-full') return { rejectUnauthorized: true };
  // Render and Railway private networks: encrypted, certificate not verified. Only for those hosts.
  if (mode === 'require' && privateNetwork) return { rejectUnauthorized: false };
  if (mode === 'disable' && isLocalHost(host)) return false;
  throw new Error(
    '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_SSL_MODE must be verify-full; disable is allowed only for a local PostgreSQL host, and require only for a Render or Railway private-network host.',
  );
}

export function createVitaPoolConfig(
  environment: VitaDatabaseEnvironment = process.env,
): PoolConfig {
  const host = requiredSetting(environment, 'JAWN_VITA_EFILE_DIY_DB_HOST');
  validateHost(host);
  const database = requiredSetting(environment, 'JAWN_VITA_EFILE_DIY_DB_NAME');
  const user = requiredSetting(environment, 'JAWN_VITA_EFILE_DIY_DB_USER');
  const password = requiredSetting(
    environment,
    'JAWN_VITA_EFILE_DIY_DB_PASSWORD',
    true,
  );
  if (database !== VITA_DATABASE_NAME) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_NAME must identify jawn_vita_efile_diy.',
    );
  }
  if (user !== VITA_RUNTIME_ROLE) {
    throw new Error(
      '[jawn_vita_efile_diy] JAWN_VITA_EFILE_DIY_DB_USER must identify jawn_vita_efile_diy_runtime.',
    );
  }

  return {
    host,
    port: requiredPort(environment),
    database,
    user,
    password,
    ssl: runtimeSsl(environment, host),
    options: `-c search_path=${VITA_DATABASE_NAME},pg_catalog`,
    max: poolMax(environment),
    connectionTimeoutMillis: 8_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 30_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000,
    application_name: 'jawn-vita-runtime',
  };
}