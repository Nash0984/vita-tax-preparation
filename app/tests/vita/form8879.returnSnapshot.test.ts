import crypto from 'node:crypto';
import { expect, it as test } from 'vitest';
import {
  createForm8879ReturnSnapshot,
  isForm8879RequestBoundToReturn,
} from '../../server/vita/ceremony/form8879.returnSnapshot';

const assert = {
  equal: (actual: unknown, expected: unknown) => expect(actual).toBe(expected),
  notEqual: (actual: unknown, expected: unknown) => expect(actual).not.toBe(expected),
};

const consentText = 'The taxpayer reviewed and approved this return.';
const taxpayerReturn = {
  id: 'return-123',
  userId: 'taxpayer-456',
  taxYear: 2025,
  filingStatus: 'single',
  formData: {
    address: { state: 'MD', street: '1 Example St' },
    calculations: { totalIncome: 12500, taxOwed: 240 },
  },
  totalTax: 240,
  efileStatus: 'draft',
  createdAt: new Date('2025-01-01T00:00:00.000Z'),
};

function requestFor(
  returnRecord: object,
  amendedOriginalReturn?: object | null,
) {
  return {
    documentId: 'form8879-return-123',
    documentType: 'tax_authorization',
    documentHash: createHash(
      createForm8879ReturnSnapshot(returnRecord, amendedOriginalReturn),
    ),
    signerId: 'taxpayer-456',
    status: 'signed',
    signatureData: {
      typedName: 'Ada Example',
      consentText,
      consentAccepted: true,
    },
  };
}

function createHash(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

test('Form 8879 return snapshot is deterministic across object-key order', () => {
  const reordered = {
    createdAt: taxpayerReturn.createdAt,
    formData: {
      calculations: { taxOwed: 240, totalIncome: 12500 },
      address: { street: '1 Example St', state: 'MD' },
    },
    totalTax: taxpayerReturn.totalTax,
    filingStatus: taxpayerReturn.filingStatus,
    taxYear: taxpayerReturn.taxYear,
    userId: taxpayerReturn.userId,
    id: taxpayerReturn.id,
    efileStatus: 'accepted',
  };

  assert.equal(
    createForm8879ReturnSnapshot(taxpayerReturn),
    createForm8879ReturnSnapshot(reordered),
  );
});

test('amended Form 8879 snapshot includes the original return amounts and filing date', () => {
  const amendedReturn = {
    ...taxpayerReturn,
    isAmended: true,
    originalReturnId: 'original-123',
  };
  const originalReturn = {
    id: 'original-123',
    refundAmount: 600,
    amountOwed: 0,
    efileSubmittedAt: new Date('2025-02-01T00:00:00.000Z'),
    efileStatus: 'accepted',
  };
  const changedOriginal = {
    ...originalReturn,
    refundAmount: 601,
  };
  const changedFilingDate = {
    ...originalReturn,
    efileSubmittedAt: new Date('2025-02-02T00:00:00.000Z'),
  };

  assert.notEqual(
    createForm8879ReturnSnapshot(amendedReturn, originalReturn),
    createForm8879ReturnSnapshot(amendedReturn, changedOriginal),
  );
  assert.notEqual(
    createForm8879ReturnSnapshot(amendedReturn, originalReturn),
    createForm8879ReturnSnapshot(amendedReturn, changedFilingDate),
  );
  assert.equal(
    isForm8879RequestBoundToReturn({
      returnId: 'return-123',
      returnRecord: amendedReturn,
      amendedOriginalReturn: originalReturn,
      signatureRequest: requestFor(amendedReturn, originalReturn),
      taxpayerUserId: 'taxpayer-456',
      expectedConsentText: consentText,
    }),
    true,
  );
  assert.equal(
    isForm8879RequestBoundToReturn({
      returnId: 'return-123',
      returnRecord: amendedReturn,
      amendedOriginalReturn: changedOriginal,
      signatureRequest: requestFor(amendedReturn, originalReturn),
      taxpayerUserId: 'taxpayer-456',
      expectedConsentText: consentText,
    }),
    false,
  );
  assert.equal(
    isForm8879RequestBoundToReturn({
      returnId: 'return-123',
      returnRecord: amendedReturn,
      amendedOriginalReturn: null,
      signatureRequest: requestFor(amendedReturn, null),
      taxpayerUserId: 'taxpayer-456',
      expectedConsentText: consentText,
    }),
    false,
  );
});

test('Form 8879 snapshot ignores workflow status but changes with return content', () => {
  const laterWorkflowState = {
    ...taxpayerReturn,
    efileStatus: 'ready',
    qualityReview: { generatedXml: { form1040: '<Return />' } },
    updatedAt: new Date('2025-01-02T00:00:00.000Z'),
  };
  const amendedAmount = {
    ...taxpayerReturn,
    totalTax: 241,
  };

  assert.equal(
    createForm8879ReturnSnapshot(taxpayerReturn),
    createForm8879ReturnSnapshot(laterWorkflowState),
  );
  assert.notEqual(
    createForm8879ReturnSnapshot(taxpayerReturn),
    createForm8879ReturnSnapshot(amendedAmount),
  );
});

test('a signed Form 8879 is bound to the same taxpayer and current return content', () => {
  const signatureRequest = requestFor(taxpayerReturn);
  const input = {
    returnId: 'return-123',
    returnRecord: taxpayerReturn,
    signatureRequest,
    taxpayerUserId: 'taxpayer-456',
    expectedConsentText: consentText,
  };

  assert.equal(isForm8879RequestBoundToReturn(input), true);
  assert.equal(
    isForm8879RequestBoundToReturn({
      ...input,
      returnRecord: { ...taxpayerReturn, totalTax: 241 },
    }),
    false,
  );
  assert.equal(
    isForm8879RequestBoundToReturn({
      ...input,
      taxpayerUserId: 'different-taxpayer',
    }),
    false,
  );
  assert.equal(
    isForm8879RequestBoundToReturn({
      ...input,
      signatureRequest: {
        ...signatureRequest,
        signatureData: { ...signatureRequest.signatureData, consentText: 'Changed consent' },
      },
    }),
    false,
  );
});

test('a previously signed return is current again only after exact content rollback', () => {
  const signatureRequest = requestFor(taxpayerReturn);
  const changedReturn = { ...taxpayerReturn, totalTax: 241 };
  const restoredReturn = { ...changedReturn, totalTax: taxpayerReturn.totalTax };

  assert.equal(
    isForm8879RequestBoundToReturn({
      returnId: 'return-123',
      returnRecord: changedReturn,
      signatureRequest,
      taxpayerUserId: 'taxpayer-456',
      expectedConsentText: consentText,
    }),
    false,
  );
  assert.equal(
    isForm8879RequestBoundToReturn({
      returnId: 'return-123',
      returnRecord: restoredReturn,
      signatureRequest,
      taxpayerUserId: 'taxpayer-456',
      expectedConsentText: consentText,
    }),
    true,
  );
});