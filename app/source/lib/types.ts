/**
 * types.ts - defensive shapes for API responses. Everything is optional so a
 * differing server response never crashes the UI.
 */

import type { ReturnStatus } from './returnStatus';

export interface TaxReturn {
  id: string | number;
  taxpayerName?: string;
  taxYear?: number;
  status?: ReturnStatus;
  refundAmount?: number | string;
  amountOwed?: number | string;
  updatedAt?: string;
  createdAt?: string;
  // Canonical reject fields (from e-file status); accept legacy aliases too.
  rejectCode?: string;
  rejectReason?: string;
  rejectionReason?: string;
  rejectionCode?: string;
  ssnLast4?: string;
  ssn?: string;
  [key: string]: unknown;
}

export interface IntakeSession {
  id: string | number;
  status?: string;
  taxYear?: number;
  workflowState?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface EfileAttempt {
  status?: string;
  rejectCode?: string;
  rejectReason?: string;
  attemptedAt?: string;
  [key: string]: unknown;
}

export interface EfileStatus {
  status?: ReturnStatus;
  rejectCode?: string;
  rejectReason?: string;
  retryCount?: number;
  attempts?: EfileAttempt[];
  [key: string]: unknown;
}

/** Canonical list envelope for GET /api/returns. */
export interface ReturnsListResponse {
  returns?: TaxReturn[];
}

/** POST /api/efile/:returnId/correct response. */
export interface CorrectResponse {
  amendedReturnId?: string | number;
}

/** Coerce an unknown API payload into an array of items defensively. */
export function toArray<T>(data: unknown, key?: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    if (key && Array.isArray((data as Record<string, unknown>)[key])) {
      return (data as Record<string, unknown>)[key] as T[];
    }
    // Common wrapper keys.
    for (const k of ['data', 'items', 'results', 'returns', 'sessions']) {
      const v = (data as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}
