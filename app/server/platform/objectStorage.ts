import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Storage, type File } from '@google-cloud/storage';
import {
  normalizeFilename,
  sha256Stream,
  validateContent,
} from '@workspace/document-security';
import { and, eq, isNull, gt } from 'drizzle-orm';
import { db } from './db';
import { deriveIntegrityKey } from '../compliance/audit';
import { issuedUploadCapabilities } from '@shared/schema';

const ALLOWED_UPLOAD_CONTENT_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/heic',
  'text/plain',
]);

const SIDECAR = 'http://127.0.0.1:1106';
let storageClient: Storage | null = null;
function getStorageClient(): Storage {
  if (!storageClient) {
    storageClient = new Storage({
      credentials: {
        audience: 'replit', subject_token_type: 'access_token',
        token_url: `${SIDECAR}/token`, type: 'external_account',
        credential_source: { url: `${SIDECAR}/credential`, format: { type: 'json', subject_token_field_name: 'access_token' } },
        universe_domain: 'googleapis.com',
      } as never,
      projectId: '',
    });
  }
  return storageClient;
}

export class InvalidObjectPathError extends Error {}

/**
 * Where documents live. The Replit sidecar exists only on Replit, so a
 * deployment elsewhere runs with uploads disabled. The switch is
 * VITA_DOCUMENT_STORAGE: "replit" or "disabled". Unset, a configured private
 * directory means replit and nothing means disabled. Any other value is
 * disabled.
 */
export type DocumentStorageMode = 'replit' | 'disabled';

export function documentStorageMode(env: NodeJS.ProcessEnv = process.env): DocumentStorageMode {
  const value = env.VITA_DOCUMENT_STORAGE;
  if (value === undefined) return (env.PRIVATE_OBJECT_DIR ?? '').trim() ? 'replit' : 'disabled';
  return value === 'replit' ? 'replit' : 'disabled';
}

export class DocumentStorageUnavailableError extends Error {
  readonly status = 503;
  readonly code = 'DOCUMENT_STORAGE_UNAVAILABLE';
  readonly expose = true;
  constructor() {
    super('Document upload is not available in this deployment.');
  }
}

function requireDocumentStorage(): void {
  if (documentStorageMode() !== 'replit') throw new DocumentStorageUnavailableError();
}
export class ObjectNotFoundError extends Error {}

function signCapability(payload: string): string {
  return createHmac('sha256', deriveIntegrityKey('upload-capability')).update(payload).digest('base64url');
}

function privateDir(): string {
  const value = process.env.PRIVATE_OBJECT_DIR?.trim();
  if (!value) throw new Error('PRIVATE_OBJECT_DIR is not configured');
  return value.replace(/^\/+|\/+$/g, '');
}
function bucketPath(value: string): { bucket: string; name: string } {
  const parts = value.replace(/^\/+/, '').split('/');
  if (parts.length < 2 || !parts[0] || !parts.slice(1).join('/')) throw new InvalidObjectPathError('Invalid private object directory');
  return { bucket: parts[0], name: parts.slice(1).join('/') };
}

/** Only paths minted by requestUploadURL are accepted for taxpayer metadata. */
export function normalizePrivateObjectPath(raw: string): string {
  if (typeof raw !== 'string' || raw.length > 2048) throw new InvalidObjectPathError('Invalid object path');
  let path = raw.trim();
  if (path.startsWith('https://storage.googleapis.com/')) {
    const url = new URL(path);
    const configured = `/${privateDir()}/`;
    if (!url.pathname.startsWith(configured)) throw new InvalidObjectPathError('Object is outside the private product directory');
    path = `/objects/${url.pathname.slice(configured.length)}`;
  }
  if (!/^\/objects\/uploads\/[0-9a-f-]{36}$/.test(path) || path.includes('..')) {
    throw new InvalidObjectPathError('Object path was not issued by this product');
  }
  return path;
}

export async function requestUploadURL(tenantId: string, userId: string, metadata: { name: string; size: number; contentType: string }): Promise<{ uploadURL: string; objectPath: string; uploadCapability: string }> {
  requireDocumentStorage();
  if (!ALLOWED_UPLOAD_CONTENT_TYPES.has(metadata.contentType)) {
    throw Object.assign(new Error('Unsupported document content type.'), {
      statusCode: 400,
      code: 'UNSUPPORTED_CONTENT_TYPE',
      expose: true,
    });
  }
  normalizeFilename(metadata.name);
  const objectName = `uploads/${randomUUID()}`;
  const nonce = randomUUID();
  const { bucket, name } = bucketPath(`${privateDir()}/${objectName}`);
  const response = await fetch(`${SIDECAR}/object-storage/signed-object-url`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    redirect: 'manual',
    body: JSON.stringify({ bucket_name: bucket, object_name: name, method: 'PUT', expires_at: new Date(Date.now() + 900_000).toISOString(), headers: { 'Content-Length': String(metadata.size), 'Content-Type': metadata.contentType } }),
  });
  if (!response.ok) throw new Error(`Unable to issue private upload URL (${response.status})`);
  const body = (await response.json()) as { signed_url?: string };
  if (!body.signed_url) throw new Error('Object storage did not return an upload URL');
  const objectPath = `/objects/${objectName}`;
  const payload = Buffer.from(JSON.stringify({
    userId,
    objectPath,
    nonce,
    ...metadata,
    expiresAt: Date.now() + 15 * 60_000,
  })).toString('base64url');
  const uploadCapability = `${payload}.${signCapability(payload)}`;
  await db.insert(issuedUploadCapabilities).values({
    nonce, tenantId, userId, objectPath, name: metadata.name, size: metadata.size,
    contentType: metadata.contentType, expiresAt: new Date(Date.now() + 15 * 60_000),
  });
  return { uploadURL: body.signed_url, objectPath, uploadCapability };
}

/** Verify the short-lived capability minted with an upload URL. */
export async function consumeIssuedObjectCapability(
  objectPath: string,
  capability: string,
  userId: string,
  metadata: { name: string; size: number; contentType: string },
): Promise<boolean> {
  const [payload, signature, ...extra] = capability.split('.');
  if (!payload || !signature || extra.length) return false;
  const expected = Buffer.from(signCapability(payload));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  try {
    const record = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as { nonce?: string; userId?: string; objectPath?: string; name?: string; size?: number; contentType?: string; expiresAt?: number };
    if (record.userId !== userId
      || record.objectPath !== objectPath
      || record.name !== metadata.name
      || record.size !== metadata.size
      || record.contentType !== metadata.contentType
      || typeof record.expiresAt !== 'number'
      || record.expiresAt < Date.now()) return false;
    if (!record.nonce) return false;
    const used = await db.update(issuedUploadCapabilities).set({ usedAt: new Date() })
      .where(and(
        eq(issuedUploadCapabilities.nonce, record.nonce),
        eq(issuedUploadCapabilities.userId, userId),
        eq(issuedUploadCapabilities.objectPath, objectPath),
        eq(issuedUploadCapabilities.name, metadata.name),
        eq(issuedUploadCapabilities.size, metadata.size),
        eq(issuedUploadCapabilities.contentType, metadata.contentType),
        isNull(issuedUploadCapabilities.usedAt),
        gt(issuedUploadCapabilities.expiresAt, new Date()),
      )).returning({ nonce: issuedUploadCapabilities.nonce });
    return used.length === 1;
  } catch {
    return false;
  }
}

export async function getPrivateObject(path: string): Promise<File> {
  requireDocumentStorage();
  const normalized = normalizePrivateObjectPath(path);
  const { bucket, name } = bucketPath(`${privateDir()}/${normalized.slice('/objects/'.length)}`);
  const file = getStorageClient().bucket(bucket).file(name);
  const [exists] = await file.exists();
  if (!exists) throw new ObjectNotFoundError('Object not found');
  return file;
}

export async function verifyPrivateObject(file: File, expected: { size: number; contentType: string }): Promise<{ valid: boolean; checksum: string }> {
  const [metadata] = await file.getMetadata();
  if (Number(metadata.size) !== expected.size
    || (metadata.contentType || '') !== expected.contentType) {
    return { valid: false, checksum: '' };
  }
  const prefixChunks: Buffer[] = [];
  for await (const chunk of file.createReadStream({ start: 0, end: 31 })) {
    prefixChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  try {
    validateContent(Buffer.concat(prefixChunks), expected.contentType);
  } catch {
    return { valid: false, checksum: '' };
  }
  const checksum = `sha256:${await sha256Stream(file.createReadStream())}`;
  return {
    valid: true,
    checksum,
  };
}

export async function deletePrivateObject(file: File): Promise<void> {
  await file.delete({ ignoreNotFound: true });
}

export async function pipePrivateObject(file: File, res: import('express').Response, filename: string): Promise<void> {
  const [metadata] = await file.getMetadata();
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 180) || 'tax-document';
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Content-Type', 'application/octet-stream');
  if (metadata.size) res.setHeader('Content-Length', String(metadata.size));
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    await pipeline(file.createReadStream(), res);
  } catch {
    if (!res.destroyed) res.destroy();
  }
}