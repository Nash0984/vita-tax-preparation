/**
 * Storage layer for vita-efile-app.
 *
 * Provides a minimal IStorage interface plus a Postgres-backed implementation
 * for the operations the services need (users, returns, documents, programs).
 * All access goes through drizzle against the local schema — no external deps.
 */

import { and, desc, eq, inArray, or } from 'drizzle-orm';
import {
  db,
  getCurrentTenantId,
  withAuthenticationBootstrap,
} from '../platform/db';
import {
  users,
  federalTaxReturns,
  marylandTaxReturns,
  benefitPrograms,
  documents,
  documentChunks,
  vitaIntakeSessions,
} from '@shared/schema';
import type {
  User,
  NewUser,
  FederalTaxReturn,
  VitaIntakeSession,
  NewFederalTaxReturn,
  MarylandTaxReturn,
  NewMarylandTaxReturn,
  BenefitProgram,
  Document,
  DocumentChunk,
} from '@shared/schema';

export interface DocumentQuery {
  programId?: string;
  benefitProgramId?: string;
  status?: string;
  limit?: number;
}

export interface IStorage {
  // Users
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getAuthenticationUserById(id: string): Promise<User | undefined>;
  getAuthenticationUserByUsername(username: string): Promise<User | undefined>;
  getUsers(filter?: { tenantId?: string; role?: string }): Promise<User[]>;
  createUser(data: NewUser): Promise<User>;
  updateUser(id: string, data: Partial<NewUser>): Promise<User | undefined>;

  // Federal returns
  getFederalTaxReturn(id: string): Promise<FederalTaxReturn | undefined>;
  getFederalTaxReturns(filter?: {
    efileStatus?: string;
    tenantId?: string;
    taxpayerUserId?: string;
    assignedVolunteerId?: string;
  }): Promise<FederalTaxReturn[]>;
  getIntakeSessionForTenant(
    id: string,
    tenantId: string,
  ): Promise<VitaIntakeSession | undefined>;
  createFederalTaxReturn(data: NewFederalTaxReturn): Promise<FederalTaxReturn>;
  updateFederalTaxReturn(
    id: string,
    data: Partial<NewFederalTaxReturn>,
  ): Promise<FederalTaxReturn | undefined>;

  // Maryland returns
  getMarylandTaxReturn(id: string): Promise<MarylandTaxReturn | undefined>;
  getMarylandTaxReturnByFederalId(
    federalReturnId: string,
  ): Promise<MarylandTaxReturn | undefined>;
  updateMarylandTaxReturn(
    id: string,
    data: Partial<NewMarylandTaxReturn>,
  ): Promise<MarylandTaxReturn | undefined>;

  // Benefit programs & documents (knowledge base)
  getBenefitProgramByCode(code: string): Promise<BenefitProgram | undefined>;
  getDocuments(query?: DocumentQuery): Promise<Document[]>;
  getDocument(id: string): Promise<Document | undefined>;
  getDocumentChunks(documentId: string): Promise<DocumentChunk[]>;
}

export class PostgresStorage implements IStorage {
  private tenantId(): string {
    const tenantId = getCurrentTenantId();
    if (!tenantId) {
      throw new Error(
        'Tenant-scoped storage access requires a connection-pinned tenant context',
      );
    }
    return tenantId;
  }

  // ---- Users ----
  async getUser(id: string): Promise<User | undefined> {
    const tenantId = this.tenantId();
    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
      .limit(1);
    return rows[0];
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const rows = await db
      .select()
      .from(users)
      .where(
        and(eq(users.username, username), eq(users.tenantId, this.tenantId())),
      )
      .limit(1);
    return rows[0];
  }

  async getAuthenticationUserById(id: string): Promise<User | undefined> {
    return withAuthenticationBootstrap(async (bootstrapDb) => {
      const rows = await bootstrapDb
        .select()
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      return rows[0];
    });
  }

  async getAuthenticationUserByUsername(
    username: string,
  ): Promise<User | undefined> {
    return withAuthenticationBootstrap(async (bootstrapDb) => {
      const rows = await bootstrapDb
        .select()
        .from(users)
        .where(eq(users.username, username))
        .limit(1);
      return rows[0];
    });
  }

  async getUsers(filter?: {
    tenantId?: string;
    role?: string;
  }): Promise<User[]> {
    const tenantId = this.tenantId();
    if (filter?.tenantId && filter.tenantId !== tenantId) return [];
    const conds = [eq(users.tenantId, tenantId)];
    if (filter?.role) conds.push(eq(users.role, filter.role));
    if (conds.length === 0) return db.select().from(users);
    return db
      .select()
      .from(users)
      .where(and(...conds));
  }

  async createUser(data: NewUser): Promise<User> {
    const tenantId = this.tenantId();
    if (!data.tenantId || data.tenantId !== tenantId)
      throw new Error('Cannot create a user for another tenant');
    const rows = await db.insert(users).values(data).returning();
    return rows[0];
  }

  async updateUser(
    id: string,
    data: Partial<NewUser>,
  ): Promise<User | undefined> {
    const tenantId = this.tenantId();
    if (data.tenantId && data.tenantId !== tenantId)
      throw new Error('Cannot move a user to another tenant');
    const rows = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
      .returning();
    return rows[0];
  }

  // ---- Federal returns ----
  async getFederalTaxReturn(id: string): Promise<FederalTaxReturn | undefined> {
    const tenantId = this.tenantId();
    const rows = await db
      .select()
      .from(federalTaxReturns)
      .where(
        and(
          eq(federalTaxReturns.id, id),
          eq(federalTaxReturns.tenantId, tenantId),
        ),
      )
      .limit(1);
    return rows[0];
  }

  async getFederalTaxReturns(filter?: {
    efileStatus?: string;
    tenantId?: string;
    taxpayerUserId?: string;
    /** Returns where the user is the filer or the linked spouse. */
    partyUserId?: string;
    assignedVolunteerId?: string;
  }): Promise<FederalTaxReturn[]> {
    const tenantId = this.tenantId();
    if (filter?.tenantId && filter.tenantId !== tenantId) return [];
    const conds = [eq(federalTaxReturns.tenantId, tenantId)];
    if (filter?.efileStatus)
      conds.push(eq(federalTaxReturns.efileStatus, filter.efileStatus));
    if (filter?.tenantId)
      conds.push(eq(federalTaxReturns.tenantId, filter.tenantId));
    if (filter?.taxpayerUserId)
      conds.push(eq(federalTaxReturns.taxpayerUserId, filter.taxpayerUserId));
    if (filter?.partyUserId) {
      conds.push(
        or(
          eq(federalTaxReturns.taxpayerUserId, filter.partyUserId),
          eq(federalTaxReturns.spouseUserId, filter.partyUserId),
        )!,
      );
    }
    if (filter?.assignedVolunteerId) {
      const assignedSessions = await db
        .select({ id: vitaIntakeSessions.id })
        .from(vitaIntakeSessions)
        .where(
          and(
            eq(vitaIntakeSessions.tenantId, tenantId),
            eq(
              vitaIntakeSessions.assignedVolunteerId,
              filter.assignedVolunteerId,
            ),
          ),
        );
      if (assignedSessions.length === 0) return [];
      conds.push(
        inArray(
          federalTaxReturns.intakeSessionId,
          assignedSessions.map((session) => session.id),
        ),
      );
    }
    const q = db.select().from(federalTaxReturns);
    if (conds.length > 0) {
      return q.where(and(...conds)).orderBy(desc(federalTaxReturns.updatedAt));
    }
    return q.orderBy(desc(federalTaxReturns.updatedAt));
  }

  async getIntakeSessionForTenant(
    id: string,
    tenantId: string,
  ): Promise<VitaIntakeSession | undefined> {
    if (tenantId !== this.tenantId()) return undefined;
    const rows = await db
      .select()
      .from(vitaIntakeSessions)
      .where(
        and(
          eq(vitaIntakeSessions.id, id),
          eq(vitaIntakeSessions.tenantId, tenantId),
        ),
      )
      .limit(1);
    return rows[0];
  }

  async createFederalTaxReturn(
    data: NewFederalTaxReturn,
  ): Promise<FederalTaxReturn> {
    const tenantId = this.tenantId();
    if (!data.tenantId || data.tenantId !== tenantId)
      throw new Error('Cannot create a return for another tenant');
    const rows = await db.insert(federalTaxReturns).values(data).returning();
    return rows[0];
  }

  async updateFederalTaxReturn(
    id: string,
    data: Partial<NewFederalTaxReturn>,
  ): Promise<FederalTaxReturn | undefined> {
    const tenantId = this.tenantId();
    if (data.tenantId && data.tenantId !== tenantId)
      throw new Error('Cannot move a return to another tenant');
    const rows = await db
      .update(federalTaxReturns)
      .set({ ...data, updatedAt: new Date() })
      .where(
        and(
          eq(federalTaxReturns.id, id),
          eq(federalTaxReturns.tenantId, tenantId),
        ),
      )
      .returning();
    return rows[0];
  }

  // ---- Maryland returns ----
  async getMarylandTaxReturn(
    id: string,
  ): Promise<MarylandTaxReturn | undefined> {
    const tenantId = this.tenantId();
    const rows = await db
      .select()
      .from(marylandTaxReturns)
      .where(
        and(
          eq(marylandTaxReturns.id, id),
          eq(marylandTaxReturns.tenantId, tenantId),
        ),
      )
      .limit(1);
    return rows[0];
  }

  async getMarylandTaxReturnByFederalId(
    federalReturnId: string,
  ): Promise<MarylandTaxReturn | undefined> {
    const tenantId = this.tenantId();
    const rows = await db
      .select()
      .from(marylandTaxReturns)
      .where(
        and(
          eq(marylandTaxReturns.federalReturnId, federalReturnId),
          eq(marylandTaxReturns.tenantId, tenantId),
        ),
      )
      .limit(1);
    return rows[0];
  }

  async updateMarylandTaxReturn(
    id: string,
    data: Partial<NewMarylandTaxReturn>,
  ): Promise<MarylandTaxReturn | undefined> {
    const tenantId = this.tenantId();
    if (data.tenantId && data.tenantId !== tenantId)
      throw new Error('Cannot move a return to another tenant');
    const rows = await db
      .update(marylandTaxReturns)
      .set({ ...data, updatedAt: new Date() })
      .where(
        and(
          eq(marylandTaxReturns.id, id),
          eq(marylandTaxReturns.tenantId, tenantId),
        ),
      )
      .returning();
    return rows[0];
  }

  // ---- Programs & documents ----
  async getBenefitProgramByCode(
    code: string,
  ): Promise<BenefitProgram | undefined> {
    const rows = await db
      .select()
      .from(benefitPrograms)
      .where(eq(benefitPrograms.code, code))
      .limit(1);
    return rows[0];
  }

  async getDocuments(query?: DocumentQuery): Promise<Document[]> {
    const tenantId = this.tenantId();
    const conds = [eq(documents.tenantId, tenantId)];
    if (query?.programId) conds.push(eq(documents.programId, query.programId));
    if (query?.benefitProgramId)
      conds.push(eq(documents.benefitProgramId, query.benefitProgramId));
    if (query?.status) conds.push(eq(documents.status, query.status));
    const q = db.select().from(documents);
    const rows = conds.length > 0 ? await q.where(and(...conds)) : await q;
    if (query?.limit) return rows.slice(0, query.limit);
    return rows;
  }

  async getDocument(id: string): Promise<Document | undefined> {
    const tenantId = this.tenantId();
    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.tenantId, tenantId)))
      .limit(1);
    return rows[0];
  }

  async getDocumentChunks(documentId: string): Promise<DocumentChunk[]> {
    return db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.documentId, documentId));
  }
}

export const storage: IStorage = new PostgresStorage();

export default storage;
