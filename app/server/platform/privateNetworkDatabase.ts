/**
 * Connections to a Postgres database on the host's private network: Render or Railway.
 *
 * Both hand out certificates that no public authority signed, so `verify-full`
 * needs a certificate copied from the database first.
 * - Render: its docs say `verify-ca` and `verify-full` do not work on internal
 *   connections (https://render.com/docs/postgresql-creating-connecting, read 2026-12-25).
 * - Railway: each database makes its own certificate authority on first boot
 *   (https://github.com/railwayapp-templates/postgres-ssl, read 2026-12-26). Its
 *   private network is WireGuard-encrypted and closed to other projects.
 *
 * This module recognises only those two private-network hosts, and for them
 * encrypts without the certificate check. Every other host keeps verify-full.
 */
import { VITA_DATABASE_NAME } from '../databaseUrlContract';

/** An internal database host is a bare name like `dpg-d5abc123xyz-a`. The external address has dots. */
const RENDER_INTERNAL_HOST = /^dpg-[a-z0-9]+-a$/i;

/** `<service>.railway.internal`, one label. The public address ends in `.proxy.rlwy.net`. */
const RAILWAY_INTERNAL_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.railway\.internal$/i;

export function isPrivateNetworkHost(host: string): boolean {
  return RENDER_INTERNAL_HOST.test(host) || RAILWAY_INTERNAL_HOST.test(host);
}

export interface OwnerConnection {
  /** The address with the database name forced to the product database. */
  connectionString: string;
  /** The address as given, apart from sslmode on a private-network host. */
  originalConnectionString: string;
  originalDatabase: string;
  host: string;
  /** Set only for a private-network host. Otherwise the address's own sslmode applies. */
  ssl?: { rejectUnauthorized: false };
}

/**
 * Render may add a suffix to the database name and Railway names it `railway`.
 * The app needs the exact name, so the deploy steps work on `jawn_vita_efile_diy` and create it when
 * the address names another database.
 */
export function ownerConnection(value: string): OwnerConnection {
  const original = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(original.protocol) || !original.hostname) {
    throw new Error('The database address must be a complete PostgreSQL URL.');
  }
  const internal = isPrivateNetworkHost(original.hostname);
  if (internal) {
    original.searchParams.delete('sslmode');
    original.searchParams.delete('ssl');
  }
  const forced = new URL(original.toString());
  forced.pathname = `/${VITA_DATABASE_NAME}`;
  return {
    connectionString: forced.toString(),
    originalConnectionString: original.toString(),
    originalDatabase: decodeURIComponent(original.pathname.slice(1)),
    host: original.hostname,
    ssl: internal ? { rejectUnauthorized: false } : undefined,
  };
}
