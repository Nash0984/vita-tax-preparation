import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../server/platform/db', () => ({ db: {} }));

import {
  DocumentStorageUnavailableError,
  documentStorageMode,
  getPrivateObject,
  requestUploadURL,
} from '../../server/platform/objectStorage';

const UPLOAD = { name: 'w2.pdf', size: 1200, contentType: 'application/pdf' };

describe('document storage mode', () => {
  it('is replit only when the switch says so, or when it is unset and a private directory is set', () => {
    expect(documentStorageMode({ VITA_DOCUMENT_STORAGE: 'replit' })).toBe('replit');
    expect(documentStorageMode({ PRIVATE_OBJECT_DIR: '/bucket/private' })).toBe('replit');
  });

  it('is disabled when nothing is configured', () => {
    expect(documentStorageMode({})).toBe('disabled');
  });

  it('is disabled when the switch says disabled, even with a private directory', () => {
    expect(documentStorageMode({ VITA_DOCUMENT_STORAGE: 'disabled', PRIVATE_OBJECT_DIR: '/bucket/private' })).toBe('disabled');
  });

  it('fails closed on any other switch value', () => {
    ['', 'Replit', 'on', 'filesystem', 'true'].forEach(value => {
      expect(documentStorageMode({ VITA_DOCUMENT_STORAGE: value, PRIVATE_OBJECT_DIR: '/bucket/private' })).toBe('disabled');
    });
  });
});

describe('disabled document storage', () => {
  const saved = { mode: process.env.VITA_DOCUMENT_STORAGE, dir: process.env.PRIVATE_OBJECT_DIR };
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock('@google-cloud/storage');
    vi.resetModules();
    if (saved.mode === undefined) delete process.env.VITA_DOCUMENT_STORAGE; else process.env.VITA_DOCUMENT_STORAGE = saved.mode;
    if (saved.dir === undefined) delete process.env.PRIVATE_OBJECT_DIR; else process.env.PRIVATE_OBJECT_DIR = saved.dir;
  });

  it('does not construct the Google Cloud Storage client at import time or while storage is disabled', async () => {
    process.env.VITA_DOCUMENT_STORAGE = 'disabled';
    vi.resetModules();
    const StorageSpy = vi.fn();
    vi.doMock('@google-cloud/storage', () => ({ Storage: StorageSpy }));
    const fresh = await import('../../server/platform/objectStorage');
    expect(StorageSpy).not.toHaveBeenCalled();
    await expect(fresh.requestUploadURL('t1', 'u1', UPLOAD)).rejects.toBeInstanceOf(
      fresh.DocumentStorageUnavailableError,
    );
    await expect(
      fresh.getPrivateObject('/objects/uploads/00000000-0000-0000-0000-000000000000'),
    ).rejects.toBeInstanceOf(fresh.DocumentStorageUnavailableError);
    expect(StorageSpy).not.toHaveBeenCalled();
  });

  it('answers upload requests with a 503 that says what to do, and never calls the network', async () => {
    process.env.VITA_DOCUMENT_STORAGE = 'disabled';
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const error = await requestUploadURL('t1', 'u1', UPLOAD).catch(e => e);
    expect(error).toBeInstanceOf(DocumentStorageUnavailableError);
    expect(error).toMatchObject({ status: 503, code: 'DOCUMENT_STORAGE_UNAVAILABLE', expose: true });
    expect(error.message).toMatch(/not available in this deployment/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses to read an object', async () => {
    process.env.VITA_DOCUMENT_STORAGE = 'disabled';
    await expect(getPrivateObject('/objects/uploads/00000000-0000-0000-0000-000000000000')).rejects.toBeInstanceOf(
      DocumentStorageUnavailableError,
    );
  });
});

describe('object storage hardening', () => {
  const saved = {
    mode: process.env.VITA_DOCUMENT_STORAGE,
    dir: process.env.PRIVATE_OBJECT_DIR,
    auditKey: process.env.AUDIT_HMAC_KEY,
    vitaAuditKey: process.env.jawn_vita_efile_diy_audit_hmac_key,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    if (saved.mode === undefined) delete process.env.VITA_DOCUMENT_STORAGE; else process.env.VITA_DOCUMENT_STORAGE = saved.mode;
    if (saved.dir === undefined) delete process.env.PRIVATE_OBJECT_DIR; else process.env.PRIVATE_OBJECT_DIR = saved.dir;
    if (saved.auditKey === undefined) delete process.env.AUDIT_HMAC_KEY; else process.env.AUDIT_HMAC_KEY = saved.auditKey;
    if (saved.vitaAuditKey === undefined) delete process.env.jawn_vita_efile_diy_audit_hmac_key; else process.env.jawn_vita_efile_diy_audit_hmac_key = saved.vitaAuditKey;
  });

  it('normalizes leading and trailing slashes in PRIVATE_OBJECT_DIR', async () => {
    const { normalizePrivateObjectPath } = await import('../../server/platform/objectStorage');
    process.env.PRIVATE_OBJECT_DIR = '///my-bucket/private///';
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(
      normalizePrivateObjectPath(`https://storage.googleapis.com/my-bucket/private/uploads/${uuid}`),
    ).toBe(`/objects/uploads/${uuid}`);
  });

  it('rejects disallowed upload content types before contacting the sidecar', async () => {
    process.env.VITA_DOCUMENT_STORAGE = 'replit';
    process.env.PRIVATE_OBJECT_DIR = '/bucket/private';
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const err = await requestUploadURL('t1', 'u1', {
      name: 'payload.html',
      size: 100,
      contentType: 'text/html',
    }).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 400, code: 'UNSUPPORTED_CONTENT_TYPE' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('destroys the response stream cleanly when reading the object fails', async () => {
    const { Readable, Writable } = await import('node:stream');
    const { pipePrivateObject } = await import('../../server/platform/objectStorage');
    const failingRead = new Readable({
      read() {
        this.destroy(new Error('storage read failed'));
      },
    });
    const res = new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    }) as unknown as import('express').Response & { setHeader: ReturnType<typeof vi.fn> };
    res.setHeader = vi.fn();
    const destroySpy = vi.spyOn(res, 'destroy');

    await pipePrivateObject(
      {
        getMetadata: async () => [{ size: '10' }],
        createReadStream: () => failingRead,
      } as never,
      res,
      'w2.pdf',
    );
    expect(destroySpy).toHaveBeenCalled();
  });

  it('derives capability HMAC signatures when only jawn_vita_efile_diy_audit_hmac_key is set', async () => {
    delete process.env.AUDIT_HMAC_KEY;
    process.env.jawn_vita_efile_diy_audit_hmac_key = 'vita-only-audit-hmac-secret';
    const { consumeIssuedObjectCapability } = await import('../../server/platform/objectStorage');
    // Invalid signature still exercises signCapability() -> deriveIntegrityKey('upload-capability') without throwing.
    await expect(
      consumeIssuedObjectCapability('/objects/uploads/123e4567-e89b-12d3-a456-426614174000', 'abc.def', 'u1', UPLOAD),
    ).resolves.toBe(false);
  });
});
