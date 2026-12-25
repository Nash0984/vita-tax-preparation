import { afterEach, describe, expect, it, vi } from 'vitest';

let capabilityUsed = false;
vi.mock('../../server/platform/db', () => ({
  db: {
    insert: () => ({ values: async () => undefined }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => {
            if (capabilityUsed) return [];
            capabilityUsed = true;
            return [{ nonce: 'consumed' }];
          },
        }),
      }),
    }),
  },
}));
import {
  TAX_DOCUMENT_EXTRACTION_UNAVAILABLE,
  extractionUnavailable,
} from '../../server/intake/taxpayerDocuments.service';
import { taxDocumentExtractionService } from '../../server/tax/taxDocumentExtraction';
import { normalizePrivateObjectPath, InvalidObjectPathError, requestUploadURL, consumeIssuedObjectCapability } from '../../server/platform/objectStorage';

afterEach(() => {
  capabilityUsed = false;
  vi.unstubAllGlobals();
  delete process.env.AUDIT_HMAC_KEY;
  delete process.env.PRIVATE_OBJECT_DIR;
});

describe('taxpayer document domain', () => {
  it('keeps extraction explicitly unavailable without an integration', () => {
    expect(TAX_DOCUMENT_EXTRACTION_UNAVAILABLE.status).toBe('review_required');
    expect(extractionUnavailable()).toEqual(TAX_DOCUMENT_EXTRACTION_UNAVAILABLE);
  });

  it('returns a review-required result without inventing tax values', async () => {
    const result = await taxDocumentExtractionService.extractTaxDocument(
      'not-read-by-the-disabled-adapter',
      'w2',
      2024,
    );

    expect(result.status).toBe('review_required');
    expect(result.reviewRequired).toBe(true);
    expect(result.extractedFields).toEqual({});
    expect(result.metadata.confidence).toBe(0);
    expect(result.metadata.warnings).toHaveLength(1);
  });

  it('accepts only product-issued private upload paths', () => {
    expect(normalizePrivateObjectPath('/objects/uploads/123e4567-e89b-12d3-a456-426614174000'))
      .toBe('/objects/uploads/123e4567-e89b-12d3-a456-426614174000');
    expect(() => normalizePrivateObjectPath('/objects/../public/file')).toThrow(InvalidObjectPathError);
    expect(() => normalizePrivateObjectPath('/objects/uploads/not-a-uuid')).toThrow(InvalidObjectPathError);
  });

  it('binds issued capability to registration metadata and rejects tampering', async () => {
    process.env.AUDIT_HMAC_KEY = 'focused-test-secret';
    process.env.PRIVATE_OBJECT_DIR = 'test-bucket/private';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ signed_url: 'https://signed.test/upload' }),
    }));
    const issued = await requestUploadURL('tenant-1', 'owner-1', {
      name: 'w2.pdf', size: 12, contentType: 'application/pdf',
    });
    expect(await consumeIssuedObjectCapability(issued.objectPath, issued.uploadCapability, 'owner-1', {
      name: 'w2.pdf', size: 12, contentType: 'application/pdf',
    })).toBe(true);
    expect(await consumeIssuedObjectCapability(issued.objectPath, issued.uploadCapability, 'owner-1', {
      name: 'w2.pdf', size: 12, contentType: 'application/pdf',
    })).toBe(false);
    capabilityUsed = false;
    const tamperedIssued = await requestUploadURL('tenant-1', 'owner-1', {
      name: 'w2.pdf', size: 12, contentType: 'application/pdf',
    });
    expect(await consumeIssuedObjectCapability(tamperedIssued.objectPath, tamperedIssued.uploadCapability, 'owner-1', {
      name: 'tampered.pdf', size: 12, contentType: 'application/pdf',
    })).toBe(false);
  });
});