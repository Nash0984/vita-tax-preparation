import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { db, withTenantDatabaseContext } from '../platform/db';
import {
  taxpayerTaxDocuments,
  taxpayerDocumentRequests,
} from '@shared/schema';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { audit, recordRequiredAudit } from '../compliance/audit';
import { authContextFromRequest, authorizeReturn } from '../filing/returnAccess';
import { authorizeIntakeSession } from './intakeAccess';
import { TAX_DOCUMENT_EXTRACTION_UNAVAILABLE } from './taxpayerDocuments.service';
import { requestTransactionFailed } from '../platform/requestTransactionState';
import {
  getPrivateObject,
  InvalidObjectPathError,
  normalizePrivateObjectPath,
  ObjectNotFoundError,
  pipePrivateObject,
  requestUploadURL,
  consumeIssuedObjectCapability,
  verifyPrivateObject,
  deletePrivateObject,
} from '../platform/objectStorage';

const router = Router();
router.use(requireAuth);
const staff = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;
const isStaff = (role: string) => (staff as readonly string[]).includes(role);
const idParam = z.string().trim().min(1).max(128);

const documentInput = z.object({
  requestId: idParam.optional(),
  taxpayerUserId: idParam.optional(),
  intakeSessionId: idParam.optional(),
  returnId: idParam.optional(),
  returnType: z.enum(['federal', 'maryland']).optional(),
  documentType: z.string().trim().min(1).max(64),
  originalFilename: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(128),
  byteSize: z.number().int().nonnegative().max(100_000_000),
  objectPath: z.string().trim().min(1).max(2048),
  uploadCapability: z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).max(2048),
  checksum: z.string().trim().max(256).optional(),
}).strict();

const requestInput = z.object({
  taxpayerUserId: idParam.optional(),
  intakeSessionId: idParam.optional(),
  returnId: idParam.optional(),
  returnType: z.enum(['federal', 'maryland']).optional(),
  documentType: z.string().trim().min(1).max(64),
  dueDate: z.coerce.date().optional(),
  notes: z.string().trim().max(4000).optional(),
}).strict();

const reviewInput = z.object({
  reviewStatus: z.enum(['pending', 'accepted', 'rejected', 'needs_correction']),
  reviewNotes: z.string().trim().max(4000).nullable().optional(),
  status: z.enum(['uploaded', 'reviewed', 'rejected']).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.reviewStatus === 'accepted' && value.status !== 'reviewed') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['status'],
      message: 'Accepted documents must explicitly have status reviewed',
    });
  }
  if (value.reviewStatus === 'rejected' && value.status && value.status !== 'rejected') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['status'],
      message: 'Rejected reviews must have status rejected',
    });
  }
  if (
    (value.reviewStatus === 'pending' || value.reviewStatus === 'needs_correction') &&
    value.status &&
    value.status !== 'uploaded'
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['status'],
      message: 'Pending or correction-required reviews must have status uploaded',
    });
  }
});
const uploadInput = z.object({
  name: z.string().trim().min(1).max(255),
  size: z.number().int().nonnegative().max(100_000_000),
  contentType: z.string().trim().min(1).max(128),
}).strict();

const requestPatch = z.object({
  status: z.enum(['requested', 'fulfilled', 'cancelled', 'overdue']).optional(),
  dueDate: z.coerce.date().nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
}).strict();

function owner(req: Parameters<typeof authContextFromRequest>[0], requested?: string) {
  if (requested && isStaff(req.user!.role)) return requested;
  return req.user!.id;
}

router.get('/documents', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const conditions = [eq(taxpayerTaxDocuments.tenantId, ctx.tenantId)];
    if (!isStaff(ctx.role)) conditions.push(eq(taxpayerTaxDocuments.taxpayerUserId, ctx.userId));
    const rows = await db.select().from(taxpayerTaxDocuments).where(and(...conditions)).orderBy(desc(taxpayerTaxDocuments.createdAt));
    await recordRequiredAudit({ tenantId: ctx.tenantId, userId: ctx.userId, action: 'VITA_TAX_DOCUMENT_METADATA_LIST', resourceType: 'taxpayer_tax_document', details: { count: rows.length } });
    res.json({ documents: rows });
  } catch (e) { next(e); }
});

router.post('/documents/upload-url', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const parsed = uploadInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: { code: 'INVALID_UPLOAD', message: 'Upload metadata is invalid' } }); return; }
    const issued = await requestUploadURL(ctx.tenantId, ctx.userId, parsed.data);
    res.status(201).json({ ...issued, metadata: parsed.data });
  } catch (e) { next(e); }
});

router.post('/documents', async (req, res, next) => {
  let uploadedObject: Awaited<ReturnType<typeof getPrivateObject>> | undefined;
  let objectDeleted = false;
  const cleanupObject = async () => {
    if (uploadedObject && !objectDeleted) {
      objectDeleted = true;
      await deletePrivateObject(uploadedObject);
    }
  };
  try {
    const ctx = authContextFromRequest(req);
    const parsed = documentInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: { code: 'INVALID_DOCUMENT', message: 'Document metadata is invalid' } }); return; }
    const data = parsed.data;
    let objectPath: string;
    try { objectPath = normalizePrivateObjectPath(data.objectPath); }
    catch (e) {
      if (e instanceof InvalidObjectPathError) { res.status(400).json({ error: { code: 'INVALID_OBJECT_PATH', message: e.message } }); return; }
      throw e;
    }
    const taxpayerUserId = owner(req, data.taxpayerUserId);
    if (data.intakeSessionId) {
      const session = await authorizeIntakeSession(
        { ...ctx, request: req },
        data.intakeSessionId,
        { action: 'tax_document_register' },
      );
      if (session.taxpayerUserId !== taxpayerUserId) {
        (res as typeof res & { [requestTransactionFailed]?: boolean })[requestTransactionFailed] = true;
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Intake session not found' } });
        return;
      }
    }
    if (data.returnId) {
      const ret = await authorizeReturn(ctx, data.returnId, {
        allowTaxpayerOwner: true,
        roles: [...staff],
        action: 'tax_document_register',
      });
      if (ret.taxpayerUserId !== taxpayerUserId) {
        (res as typeof res & { [requestTransactionFailed]?: boolean })[requestTransactionFailed] = true;
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Return not found' } });
        return;
      }
    }
    if (!(await consumeIssuedObjectCapability(objectPath, data.uploadCapability, ctx.userId, {
      name: data.originalFilename, size: data.byteSize, contentType: data.contentType,
    }))) {
      res.status(400).json({ error: { code: 'INVALID_UPLOAD_CAPABILITY', message: 'Upload URL was not issued for this user or has expired' } }); return;
    }
    const object = await getPrivateObject(objectPath);
    uploadedObject = object;
    const integrity = await verifyPrivateObject(object, {
      size: data.byteSize, contentType: data.contentType,
    });
    if (data.byteSize > 100_000_000 || !integrity.valid || !integrity.checksum) {
      await deletePrivateObject(object);
      res.status(400).json({ error: { code: 'UPLOAD_METADATA_MISMATCH', message: 'Uploaded object metadata does not match the issued upload' } }); return;
    }
    if (data.requestId) {
      const requests = await db.select().from(taxpayerDocumentRequests).where(and(
        eq(taxpayerDocumentRequests.id, data.requestId),
        eq(taxpayerDocumentRequests.tenantId, ctx.tenantId),
        eq(taxpayerDocumentRequests.taxpayerUserId, taxpayerUserId),
      )).limit(1);
      const request = requests[0];
      if (!request || request.status === 'fulfilled' || request.documentType !== data.documentType) {
        await cleanupObject();
        (res as typeof res & { [requestTransactionFailed]?: boolean })[requestTransactionFailed] = true;
        res.status(404).json({ error: { code: 'DOCUMENT_REQUEST_NOT_FOUND', message: 'Document request not found' } }); return;
      }
    }
    const rows = await db.insert(taxpayerTaxDocuments).values({
      id: nanoid(), tenantId: ctx.tenantId, taxpayerUserId,
      intakeSessionId: data.intakeSessionId, returnId: data.returnId, returnType: data.returnType,
      documentType: data.documentType, originalFilename: data.originalFilename,
      contentType: data.contentType, byteSize: data.byteSize, objectPath,
      checksum: integrity.checksum, extractionStatus: 'review_required',
    }).returning();
    const document = rows[0];
    if (data.requestId) {
      const fulfilled = await db.update(taxpayerDocumentRequests).set({
        status: 'fulfilled',
        fulfilledByDocumentId: document.id,
        fulfilledAt: new Date(),
        updatedAt: new Date(),
      }).where(and(
        eq(taxpayerDocumentRequests.id, data.requestId),
        eq(taxpayerDocumentRequests.tenantId, ctx.tenantId),
        eq(taxpayerDocumentRequests.taxpayerUserId, taxpayerUserId),
        eq(taxpayerDocumentRequests.status, 'requested'),
      )).returning();
      if (!fulfilled[0]) {
        await cleanupObject();
        (res as typeof res & { [requestTransactionFailed]?: boolean })[requestTransactionFailed] = true;
        res.status(409).json({ error: { code: 'DOCUMENT_REQUEST_ALREADY_FULFILLED', message: 'Document request is no longer available' } }); return;
      }
    }
    await recordRequiredAudit({
      tenantId: ctx.tenantId, userId: ctx.userId,
      action: data.requestId ? 'VITA_TAX_DOCUMENT_REGISTER_AND_FULFILL' : 'VITA_TAX_DOCUMENT_REGISTER',
      resourceType: 'taxpayer_tax_document', resourceId: document.id,
      details: { linkedRequest: Boolean(data.requestId), documentType: data.documentType },
    });
    res.status(201).json({ document: rows[0], extraction: TAX_DOCUMENT_EXTRACTION_UNAVAILABLE });
  } catch (e) {
    if (uploadedObject && !objectDeleted) {
      try { await cleanupObject(); } catch { /* orphan reconciliation handles unavailable cleanup */ }
    }
    next(e);
  }
});

router.get('/documents/:id/file', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const rows = await db.select().from(taxpayerTaxDocuments).where(and(
      eq(taxpayerTaxDocuments.id, req.params.id),
      eq(taxpayerTaxDocuments.tenantId, ctx.tenantId),
    )).limit(1);
    const document = rows[0];
    if (!document || (!isStaff(ctx.role) && document.taxpayerUserId !== ctx.userId)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Tax document not found' } }); return;
    }
    // Commit the download audit in an isolated transaction before streaming so
    // the audit advisory lock is never held while serving up to 100 MB.
    await withTenantDatabaseContext(
      ctx.tenantId,
      () =>
        recordRequiredAudit({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          action: 'VITA_TAX_DOCUMENT_FILE_DOWNLOAD',
          resourceType: 'taxpayer_tax_document',
          resourceId: document.id,
          details: { contentType: document.contentType, byteSize: document.byteSize },
          useExistingTransaction: true,
        }),
      { isolated: true },
    );
    const file = await getPrivateObject(document.objectPath);
    await pipePrivateObject(file, res, document.originalFilename);
  } catch (e) {
    if (e instanceof ObjectNotFoundError) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Object not found' } }); return; }
    next(e);
  }
});

// Object-path serving is still metadata/ACL checked; a guessed private path
// cannot bypass the taxpayer document ownership record.
router.get('/objects/*', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const rawPath = (req.params as { 0?: string | string[] })[0];
    const wildcard = Array.isArray(rawPath) ? rawPath.join('/') : rawPath;
    if (!wildcard) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Object not found' } }); return; }
    const path = normalizePrivateObjectPath(`/objects/${wildcard}`);
    const rows = await db.select().from(taxpayerTaxDocuments).where(and(
      eq(taxpayerTaxDocuments.objectPath, path),
      eq(taxpayerTaxDocuments.tenantId, ctx.tenantId),
    )).limit(1);
    if (!rows[0] || (!isStaff(ctx.role) && rows[0].taxpayerUserId !== ctx.userId)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Object not found' } }); return;
    }
    const document = rows[0];
    await withTenantDatabaseContext(
      ctx.tenantId,
      () =>
        recordRequiredAudit({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          action: 'VITA_TAX_DOCUMENT_OBJECT_DOWNLOAD',
          resourceType: 'taxpayer_tax_document',
          resourceId: document.id,
          details: { contentType: document.contentType, byteSize: document.byteSize },
          useExistingTransaction: true,
        }),
      { isolated: true },
    );
    await pipePrivateObject(await getPrivateObject(path), res, document.originalFilename);
  } catch (e) {
    if (e instanceof InvalidObjectPathError || e instanceof ObjectNotFoundError) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Object not found' } }); return;
    }
    next(e);
  }
});

router.patch('/documents/:id/review', requireRole(...staff), audit('VITA_TAX_DOCUMENT_REVIEW', 'taxpayer_tax_document'), async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const parsed = reviewInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: { code: 'INVALID_REVIEW', message: 'Review metadata is invalid' } }); return; }
    const documentStatus = parsed.data.reviewStatus === 'accepted'
      ? 'reviewed'
      : parsed.data.reviewStatus === 'rejected'
        ? 'rejected'
        : 'uploaded';
    const extractionStatus = parsed.data.reviewStatus === 'accepted'
      ? 'completed'
      : 'review_required';
    const rows = await db.update(taxpayerTaxDocuments).set({
      ...parsed.data,
      status: documentStatus,
      ...(extractionStatus ? { extractionStatus } : {}),
      reviewedByUserId: ctx.userId, reviewedAt: new Date(), updatedAt: new Date(),
    }).where(and(eq(taxpayerTaxDocuments.id, Array.isArray(req.params.id) ? (req.params.id[0] ?? '') : req.params.id), eq(taxpayerTaxDocuments.tenantId, ctx.tenantId))).returning();
    if (!rows[0]) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Tax document not found' } }); return; }
    res.json({ document: rows[0] });
  } catch (e) { next(e); }
});

router.post('/documents/:id/extract', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const rows = await db.select().from(taxpayerTaxDocuments).where(and(
      eq(taxpayerTaxDocuments.id, req.params.id),
      eq(taxpayerTaxDocuments.tenantId, ctx.tenantId),
    )).limit(1);
    const document = rows[0];
    if (!document || (!isStaff(ctx.role) && document.taxpayerUserId !== ctx.userId)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Tax document not found' } });
      return;
    }
    res.status(200).json({
      extraction: {
        ...TAX_DOCUMENT_EXTRACTION_UNAVAILABLE,
        reviewRequired: true,
        extractedFields: {},
      },
    });
  } catch (e) {
    next(e);
  }
});

router.get('/document-requests', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const conditions = [eq(taxpayerDocumentRequests.tenantId, ctx.tenantId)];
    if (!isStaff(ctx.role)) conditions.push(eq(taxpayerDocumentRequests.taxpayerUserId, ctx.userId));
    const rows = await db.select().from(taxpayerDocumentRequests).where(and(...conditions)).orderBy(desc(taxpayerDocumentRequests.createdAt));
    await recordRequiredAudit({ tenantId: ctx.tenantId, userId: ctx.userId, action: 'VITA_DOCUMENT_REQUEST_LIST', resourceType: 'taxpayer_document_request', details: { count: rows.length } });
    res.json({ requests: rows });
  } catch (e) { next(e); }
});

router.post('/document-requests', requireRole(...staff), audit('VITA_DOCUMENT_REQUEST_CREATE', 'taxpayer_document_request'), async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const parsed = requestInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: { code: 'INVALID_DOCUMENT_REQUEST', message: 'Document request is invalid' } }); return; }
    const data = parsed.data;
    const rows = await db.insert(taxpayerDocumentRequests).values({
      id: nanoid(), tenantId: ctx.tenantId, taxpayerUserId: owner(req, data.taxpayerUserId),
      intakeSessionId: data.intakeSessionId, returnId: data.returnId, returnType: data.returnType,
      documentType: data.documentType, dueDate: data.dueDate, notes: data.notes, requestedByUserId: ctx.userId,
    }).returning();
    res.status(201).json({ request: rows[0] });
  } catch (e) { next(e); }
});

router.patch('/document-requests/:id', requireRole(...staff), async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const parsed = requestPatch.safeParse(req.body);
    if (!parsed.success || parsed.data.status === 'fulfilled') {
      res.status(400).json({ error: { code: 'INVALID_DOCUMENT_REQUEST_UPDATE', message: 'Request update is invalid' } }); return;
    }
    const values = { ...parsed.data, updatedAt: new Date() };
    const reqId = Array.isArray(req.params.id) ? (req.params.id[0] ?? '') : req.params.id;
    const conditions = [eq(taxpayerDocumentRequests.id, reqId), eq(taxpayerDocumentRequests.tenantId, ctx.tenantId)];
    const rows = await db.update(taxpayerDocumentRequests).set(values).where(and(...conditions)).returning();
    if (!rows[0]) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Document request not found' } }); return; }
    await recordRequiredAudit({ tenantId: ctx.tenantId, userId: ctx.userId, action: 'VITA_DOCUMENT_REQUEST_MUTATE', resourceType: 'taxpayer_document_request', resourceId: rows[0].id, details: { status: parsed.data.status ?? null } });
    res.json({ request: rows[0] });
  } catch (e) { next(e); }
});

export default router;
