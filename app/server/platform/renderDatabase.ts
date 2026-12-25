/**
 * Connections to a Render Postgres database on Render's private network.
 *
 * Internal connections use self-signed certificates, so Render's docs say
 * `verify-ca` and `verify-full` do not work there and `sslmode=require` is the
 * strongest setting (https://render.com/docs/postgresql-creating-connecting,
 * read 2026-12-25). This module recognises only the private-network host and
 * relaxes the certificate check for it. Every other host keeps verify-full.
 */
import { VITA_DATABASE_NAME } from '../databaseUrlContract';

/** An internal database host is a bare name like `dpg-d5abc123xyz-a`. The external address has dots. */
const RENDER_INTERNAL_HOST = /^dpg-[a-z0-9]+-a$/i;

export function isRenderInternalHost(host: string): boolean {
  return RENDER_INTERNAL_HOST.test(host);
}

export interface OwnerConnection {
  /** The address with the database name forced to the product database. */
  connectionString: string;
  /** The address as given, apart from sslmode on a Render internal host. */
  originalConnectionString: string;
  originalDatabase: string;
  host: string;
  /** Set only for a Render internal host. Otherwise the address's own sslmode applies. */
  ssl?: { rejectUnauthorized: false };
}

/**
 * Render may add a suffix to the database name, and the app needs the exact
 * name, so the deploy steps work on `jawn_vita_efile_diy` and create it when
 * the address names another database.
 */
export function ownerConnection(value: string): OwnerConnection {
  const original = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(original.protocol) || !original.hostname) {
    throw new Error('The database address must be a complete PostgreSQL URL.');
  }
  const internal = isRenderInternalHost(original.hostname);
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
