/**
 * VITA Identity Document Verification Service
 *
 * Uses Gemini Vision API to verify identity documents (IDs, SSN cards, selfies).
 * Matches GetYourRefund's document verification workflow.
 *
 * Integrates with:
 * - JAWN's existing Gemini Vision API infrastructure
 * - JAWN's Object Storage for document storage
 * - JAWN's document verification pipeline
 */

import { db } from '../platform/db';
import { vitaIntakeSessions } from '@shared/schema';
import { eq } from 'drizzle-orm';
import { logger } from '../platform/logger.service';

export interface IdVerificationResult {
  status: 'verified' | 'failed' | 'manual_review';
  confidence: number; // 0-100
  extractedFields: {
    firstName?: string;
    lastName?: string;
    middleName?: string;
    dateOfBirth?: string;
    address?: string;
    documentNumber?: string;
    expirationDate?: string;
    issuingState?: string;
  };
  matchDetails: {
    nameMatch: boolean;
    nameMatchScore: number;
    dobMatch: boolean;
    addressMatch: boolean;
    addressMatchScore: number;
    documentValid: boolean;
    documentExpired: boolean;
  };
  warnings: string[];
  errors: string[];
}

export interface SsnVerificationResult {
  status: 'verified' | 'failed' | 'manual_review';
  confidence: number;
  extractedSsn?: string; // Last 4 digits only for security
  nameOnCard?: string;
  matchDetails: {
    nameMatch: boolean;
    ssnFormatValid: boolean;
  };
  warnings: string[];
  errors: string[];
}

export interface SelfieMatchResult {
  status: 'matched' | 'no_match' | 'manual_review';
  confidence: number;
  livenessCheck: boolean;
  matchScore: number;
  warnings: string[];
}

/**
 * Verify ID document using Gemini Vision
 */
/**
 * Verify ID document — STANDALONE VITA product.
 *
 * Automated AI identity verification is not available. This always returns a
 * "manual_review" result (a human must verify the document) and records the
 * status on the session. No AI, no network.
 */
export async function verifyIdDocument(
  sessionId: string,
  _frontImageUrl: string,
  _backImageUrl?: string,
  _expectedData?: {
    firstName?: string;
    lastName?: string;
    dateOfBirth?: string;
    address?: string;
  },
): Promise<IdVerificationResult> {
  logger.info('ID document verification requires manual review (AI disabled)', {
    sessionId,
  });

  const result: IdVerificationResult = {
    status: 'manual_review',
    confidence: 0,
    extractedFields: {},
    matchDetails: {
      nameMatch: false,
      nameMatchScore: 0,
      dobMatch: false,
      addressMatch: false,
      addressMatchScore: 0,
      documentValid: false,
      documentExpired: false,
    },
    warnings: [
      'Automated verification is not available in the standalone VITA product; manual verification required.',
    ],
    errors: [],
  };

  await db
    .update(vitaIntakeSessions)
    .set({
      primaryIdVerificationStatus: result.status,
      primaryIdVerificationConfidence: result.confidence,
      primaryIdVerifiedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(vitaIntakeSessions.id, sessionId));

  return result;
}

/**
 * Verify SSN card using Gemini Vision
 */
export async function verifySsnCard(
  sessionId: string,
  imageUrl: string,
  expectedName?: string,
  expectedSsnLast4?: string,
): Promise<SsnVerificationResult> {
  logger.info('Starting SSN card verification', { sessionId });

  // For security, we only extract and compare last 4 digits
  // Full implementation would use Gemini Vision to extract SSN info

  // Placeholder implementation - in production would use Gemini Vision
  const result: SsnVerificationResult = {
    status: 'manual_review',
    confidence: 0,
    warnings: ['SSN card verification requires manual review for security'],
    errors: [],
    matchDetails: {
      nameMatch: false,
      ssnFormatValid: false,
    },
  };

  // Update session
  await db
    .update(vitaIntakeSessions)
    .set({
      primarySsnVerificationStatus: result.status,
      primarySsnVerificationConfidence: result.confidence,
      primarySsnVerifiedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(vitaIntakeSessions.id, sessionId));

  return result;
}

/**
 * Match selfie to ID photo
 */
export async function matchSelfieToId(
  sessionId: string,
  selfieUrl: string,
  idPhotoUrl: string,
): Promise<SelfieMatchResult> {
  logger.info('Starting selfie match verification', { sessionId });

  // Placeholder - in production would use Gemini Vision for face comparison
  const result: SelfieMatchResult = {
    status: 'manual_review',
    confidence: 0,
    livenessCheck: false,
    matchScore: 0,
    warnings: ['Selfie matching requires manual review'],
  };

  // Update session
  await db
    .update(vitaIntakeSessions)
    .set({
      primarySelfieMatchStatus: result.status,
      primarySelfieMatchConfidence: result.confidence,
      primarySelfieMatchedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(vitaIntakeSessions.id, sessionId));

  return result;
}

/**
 * Calculate overall document verification score
 */
export async function calculateOverallVerificationScore(
  sessionId: string,
): Promise<{
  score: number;
  complete: boolean;
  flags: string[];
}> {
  const session = await db
    .select({
      primaryIdVerificationStatus:
        vitaIntakeSessions.primaryIdVerificationStatus,
      primaryIdVerificationConfidence:
        vitaIntakeSessions.primaryIdVerificationConfidence,
      primarySsnVerificationStatus:
        vitaIntakeSessions.primarySsnVerificationStatus,
      primarySsnVerificationConfidence:
        vitaIntakeSessions.primarySsnVerificationConfidence,
      primarySelfieMatchStatus: vitaIntakeSessions.primarySelfieMatchStatus,
      primarySelfieMatchConfidence:
        vitaIntakeSessions.primarySelfieMatchConfidence,
      spouseIdVerificationStatus: vitaIntakeSessions.spouseIdVerificationStatus,
      maritalStatusDec31: vitaIntakeSessions.maritalStatusDec31,
    })
    .from(vitaIntakeSessions)
    .where(eq(vitaIntakeSessions.id, sessionId))
    .limit(1);

  if (!session[0]) {
    throw new Error('Session not found');
  }

  const s = session[0];
  const flags: string[] = [];
  let totalScore = 0;
  let components = 0;

  // Primary ID verification
  if (s.primaryIdVerificationStatus === 'verified') {
    totalScore += s.primaryIdVerificationConfidence || 100;
    components++;
  } else if (s.primaryIdVerificationStatus === 'failed') {
    flags.push('Primary ID verification failed');
  } else if (s.primaryIdVerificationStatus === 'manual_review') {
    flags.push('Primary ID requires manual review');
    totalScore += 50;
    components++;
  }

  // SSN verification
  if (s.primarySsnVerificationStatus === 'verified') {
    totalScore += s.primarySsnVerificationConfidence || 100;
    components++;
  } else if (s.primarySsnVerificationStatus === 'manual_review') {
    flags.push('SSN card requires manual review');
  }

  // Selfie match
  if (s.primarySelfieMatchStatus === 'matched') {
    totalScore += s.primarySelfieMatchConfidence || 100;
    components++;
  } else if (s.primarySelfieMatchStatus === 'no_match') {
    flags.push('Selfie does not match ID photo');
  }

  // Spouse verification (if married)
  if (
    s.maritalStatusDec31 === 'married' &&
    s.spouseIdVerificationStatus !== 'verified'
  ) {
    flags.push('Spouse ID verification incomplete');
  }

  const score = components > 0 ? Math.round(totalScore / components) : 0;
  const complete =
    s.primaryIdVerificationStatus === 'verified' && flags.length === 0;

  // Update session with aggregate score
  await db
    .update(vitaIntakeSessions)
    .set({
      documentVerificationComplete: complete,
      documentVerificationScore: score,
      documentVerificationFlags: flags,
      updatedAt: new Date(),
    })
    .where(eq(vitaIntakeSessions.id, sessionId));

  return { score, complete, flags };
}

export const vitaIdentityVerificationService = {
  verifyIdDocument,
  verifySsnCard,
  matchSelfieToId,
  calculateOverallVerificationScore,
};

export default vitaIdentityVerificationService;
