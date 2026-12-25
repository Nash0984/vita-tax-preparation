/**
 * Tax document extraction — STANDALONE VITA e-file product.
 *
 * Automated (AI) document extraction is NOT available in this standalone product.
 * Manual data entry is the supported path. This module returns an explicit
 * review-required result rather than throwing or fabricating tax values.
 */

import { createLogger } from '../platform/logger.service';

const logger = createLogger('taxDocumentExtraction');

export interface TaxDocumentExtractionResult {
  status: 'review_required';
  documentType: string;
  taxYear: number;
  extractedFields: Record<string, unknown>;
  reviewRequired: true;
  metadata: {
    confidence: number;
    warnings: string[];
    processingTime: number;
  };
}

/** W-2 data (manual-entry shape). */
export interface W2Data {
  employerName?: string;
  employerEIN?: string;
  box1_wages: number;
  box2_federalWithholding: number;
  box3_socialSecurityWages?: number;
  box4_socialSecurityWithholding?: number;
  box5_medicareWages?: number;
  box6_medicareWithholding?: number;
  box16_stateWages?: number;
  box17_stateWithholding?: number;
}

export interface Form1099MISCData {
  payerName?: string;
  box1_rents?: number;
  box2_royalties?: number;
  box3_otherIncome?: number;
}

export interface Form1099NECData {
  payerName?: string;
  box1_nonemployeeCompensation: number;
}

const NOT_AVAILABLE_MESSAGE =
  'Automated document AI extraction is not available in the standalone VITA e-file product. ' +
  'A qualified preparer must review and enter the document values manually before filing.';

export const taxDocumentExtractionService = {
  async extractTaxDocument(
    _base64Image: string,
    documentType: string,
    taxYear: number,
  ): Promise<TaxDocumentExtractionResult> {
    logger.warn('extractTaxDocument requires qualified manual review', {
      documentType,
      taxYear,
    });
    return {
      status: 'review_required',
      documentType,
      taxYear,
      extractedFields: {},
      reviewRequired: true,
      metadata: {
        confidence: 0,
        warnings: [NOT_AVAILABLE_MESSAGE],
        processingTime: 0,
      },
    };
  },
};

export default taxDocumentExtractionService;
