import type { User } from '../../shared/schema';

declare global {
  namespace Express {
    interface Request {
      user?: (Pick<User, 'id' | 'username' | 'role' | 'tenantId'> & {
        productId?: string;
      }) | null;
      tenant?: { tenantId: string };
      requestId?: string;
    }
  }
}

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    pendingMfaUserId?: string;
    pendingMfaExpiresAt?: number;
    mfaVerified?: boolean;
    userSessionVersion?: number;
    productId?: string;
  }
}

export {};
