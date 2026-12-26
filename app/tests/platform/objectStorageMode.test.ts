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
