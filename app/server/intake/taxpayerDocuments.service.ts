/**
 * Product-local taxpayer document domain helpers.
 *
 * Object storage is deliberately outside this service: callers provide the
 * already-created object path and queryable metadata, never file bytes.
 */
export const TAX_DOCUMENT_EXTRACTION_UNAVAILABLE = {
  status: 'review_required' as const,
  reason:
    'Automated extraction is unavailable. A qualified preparer must review and enter the tax document values manually before filing.',
};

export function extractionUnavailable(): typeof TAX_DOCUMENT_EXTRACTION_UNAVAILABLE {
  return TAX_DOCUMENT_EXTRACTION_UNAVAILABLE;
}