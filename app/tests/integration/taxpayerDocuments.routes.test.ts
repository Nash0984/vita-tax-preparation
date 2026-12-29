import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const inserted: Array<Record<string, unknown>> = [];
const updated: Array<Record<string, unknown>> = [];
let visibleDocument: Record<string, unknown> | undefined = {
  id: 'document-1',
  tenantId: 'tenant-1',
  taxpayerUserId: 'taxpayer-1',
  extractionStatus: 'review_required',
};
const signedCapability = 'eyJ1c2VySWQiOiJ0YXhwYXllci0xIn0.signature';

vi.mock('../../server/platform/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (visibleDocument ? [visibleDocument] : []),
        }),
      }),
    }),
    insert: () => ({
      values: (value: Record<string, unknown>) => ({
        returning: async () => {
          inserted.push(value);
          return [{ id: 'document-1', ...value }];
        },
      }),
    }),
    update: () => ({
      set: (value: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            updated.push(value);
            return [{ id: 'document-1', ...visibleDocument, ...value }];
          },
        }),
      }),
    }),
  },
}));

vi.mock('../../server/identity/auth', () => ({
  requireAuth: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => {
    req.user = {
      id: 'taxpayer-1',
      username: 'taxpayer',
      role: 'taxpayer',
      tenantId: 'tenant-1',
      active: true,
    };
    next();
  },
}));

vi.mock('../../server/identity/rbac', () => ({
  requireRole: () => (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
}));

vi.mock('../../server/compliance/audit', () => ({
  audit: () => (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
  recordRequiredAudit: vi.fn(async () => ({ id: 'audit-1' })),
}));

vi.mock('../../server/filing/returnAccess', () => ({
  authContextFromRequest: () => ({
    userId: 'taxpayer-1',
    tenantId: 'tenant-1',
    role: 'taxpayer',
  }),
}));

vi.mock('../../server/platform/objectStorage', () => ({
  InvalidObjectPathError: class InvalidObjectPathError extends Error {},
  ObjectNotFoundError: class ObjectNotFoundError extends Error {},
  requestUploadURL: async () => ({
    uploadURL: 'https://storage.test/upload',
    objectPath: '/objects/uploads/123e4567-e89b-12d3-a456-426614174000',
    uploadCapability: signedCapability,
  }),
  normalizePrivateObjectPath: (path: string) => path,
  consumeIssuedObjectCapability: (
    _path: string,
    capability: string,
  ) => capability === signedCapability,
  getPrivateObject: async () => ({}),
  verifyPrivateObject: async () => ({ valid: true, checksum: 'sha256:server-derived' }),
  deletePrivateObject: async () => undefined,
  pipePrivateObject: async () => undefined,
}));

import taxpayerDocumentsRoutes from '../../server/intake/taxpayerDocuments.routes';

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/tax', taxpayerDocumentsRoutes);
  return instance;
}

describe('taxpayer document route contract', () => {
  beforeEach(() => {
    inserted.splice(0);
    updated.splice(0);
    visibleDocument = {
      id: 'document-1',
      tenantId: 'tenant-1',
      taxpayerUserId: 'taxpayer-1',
      extractionStatus: 'review_required',
    };
  });

  it('accepts the signed capability returned by the upload-url route', async () => {
    const issued = await request(app())
      .post('/api/tax/documents/upload-url')
      .send({ name: 'w2.pdf', size: 12, contentType: 'application/pdf' })
      .expect(201);

    expect(issued.body.uploadCapability).toBe(signedCapability);

    const registered = await request(app())
      .post('/api/tax/documents')
      .send({
        documentType: 'w2',
        originalFilename: 'w2.pdf',
        contentType: 'application/pdf',
        byteSize: 12,
        objectPath: issued.body.objectPath,
        uploadCapability: issued.body.uploadCapability,
      })
      .expect(201);

    expect(inserted).toHaveLength(1);
    expect(registered.body.document.id).toBe(inserted[0].id);
    expect(inserted[0].extractionStatus).toBe('review_required');
  });

  it('returns an explicit manual-review result within the taxpayer tenant scope', async () => {
    const response = await request(app())
      .post('/api/tax/documents/document-1/extract')
      .expect(200);

    expect(response.body.extraction.status).toBe('review_required');
    expect(response.body.extraction.reviewRequired).toBe(true);
    expect(response.body.extraction.extractedFields).toEqual({});
  });

  it('denies extraction for a non-owner taxpayer', async () => {
    visibleDocument = {
      id: 'document-1',
      tenantId: 'tenant-1',
      taxpayerUserId: 'another-taxpayer',
      extractionStatus: 'review_required',
    };

    await request(app())
      .post('/api/tax/documents/document-1/extract')
      .expect(404);
  });

  it('denies extraction when the document belongs to another tenant', async () => {
    visibleDocument = undefined;

    await request(app())
      .post('/api/tax/documents/document-1/extract')
      .expect(404);
  });

  it('marks extraction completed only after qualified staff accepts review', async () => {
    await request(app())
      .patch('/api/tax/documents/document-1/review')
      .send({
        reviewStatus: 'accepted',
        status: 'reviewed',
        reviewNotes: 'Manually verified against source document',
      })
      .expect(200);

    expect(updated[0].extractionStatus).toBe('completed');
  });

  it('preserves review-required status for an incomplete review', async () => {
    await request(app())
      .patch('/api/tax/documents/document-1/review')
      .send({ reviewStatus: 'needs_correction', reviewNotes: 'Missing box 2 value' })
      .expect(200);

    expect(updated[0].extractionStatus).toBe('review_required');
  });

  it('restores review-required when a previously completed document needs correction', async () => {
    visibleDocument = {
      id: 'document-1',
      tenantId: 'tenant-1',
      taxpayerUserId: 'taxpayer-1',
      extractionStatus: 'completed',
    };

    await request(app())
      .patch('/api/tax/documents/document-1/review')
      .send({ reviewStatus: 'needs_correction', status: 'uploaded', reviewNotes: 'Recheck box 2' })
      .expect(200);

    expect(updated[0].extractionStatus).toBe('review_required');
  });

  it('rejects an accepted review with a non-reviewed document status', async () => {
    await request(app())
      .patch('/api/tax/documents/document-1/review')
      .send({ reviewStatus: 'accepted', status: 'uploaded' })
      .expect(400);

    expect(updated).toHaveLength(0);
  });

  it('rejects a correction review that contradicts a reviewed document status', async () => {
    await request(app())
      .patch('/api/tax/documents/document-1/review')
      .send({ reviewStatus: 'needs_correction', status: 'reviewed' })
      .expect(400);

    expect(updated).toHaveLength(0);
  });

  it('rejects a malformed capability before registration', async () => {
    await request(app())
      .post('/api/tax/documents')
      .send({
        documentType: 'w2',
        originalFilename: 'w2.pdf',
        contentType: 'application/pdf',
        byteSize: 12,
        objectPath: '/objects/uploads/123e4567-e89b-12d3-a456-426614174000',
        uploadCapability: 'not-a-signed-capability',
      })
      .expect(400);

    expect(inserted).toHaveLength(0);
  });

  it('rejects filenames longer than 255 characters', async () => {
    const longName = `${'a'.repeat(256)}.pdf`;
    await request(app())
      .post('/api/tax/documents/upload-url')
      .send({ name: longName, size: 12, contentType: 'application/pdf' })
      .expect(400);

    await request(app())
      .post('/api/tax/documents')
      .send({
        documentType: 'w2',
        originalFilename: longName,
        contentType: 'application/pdf',
        byteSize: 12,
        objectPath: '/objects/uploads/123e4567-e89b-12d3-a456-426614174000',
        uploadCapability: signedCapability,
      })
      .expect(400);

    expect(inserted).toHaveLength(0);
  });
});