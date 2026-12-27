/**
 * Stores what only the client may answer on a 2026 return.
 *
 * Rules kept here:
 * - Only the filer or the linked spouse can answer, each in their own account.
 * - Answers are encrypted at rest and are never returned to anyone, logged or audited.
 *   Callers get dates, and the calculation gets the Schedule 3-A answer.
 * - The review copy carries a seal over each person's answers, so a changed answer
 *   breaks every signature without the document showing the answer.
 *
 * Table: migration 0014_return_client_answers.sql. Call inside a request's database context.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FederalTaxReturn } from '@shared/schema';
import type { ClientAnswers2026, ClientQuestionsStatus, SignerRole } from '@shared/clientQuestions2026';
import { storedForm1040For2026 } from '@shared/form1040For2026';
import { deriveIntegrityKey } from '../compliance/audit';
import { db } from '../platform/db';
import type { RefundedCreditAnswer } from '../tax/authority/programs/federal/income-tax/schedule-3-a';
import { createPinCipher, keyringFromEnvironment } from '../vita/ceremony/pinCipher';

const ID_BYTES = 16;

export class ClientAnswersUnavailableError extends Error {
  readonly status = 503;
  readonly code = 'CLIENT_ANSWERS_NOT_CONFIGURED';
  readonly expose = true;
  constructor() {
    super('These questions are not set up on this server yet. Nothing was saved.');
  }
}

interface StoredAnswer {
  role: SignerRole;
  answeredBy: string;
  answeredAt: Date;
  answers: ClientAnswers2026;
}

function cipher() {
  try {
    return createPinCipher(keyringFromEnvironment());
  } catch {
    // The cause names a setting, never a value.
    throw new ClientAnswersUnavailableError();
  }
}

async function rows(query: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  return ((await db.execute(query)) as unknown as { rows: Record<string, unknown>[] }).rows;
}

export async function saveClientAnswers(input: {
  ret: Pick<FederalTaxReturn, 'id' | 'tenantId'>;
  role: SignerRole;
  userId: string;
  answers: ClientAnswers2026;
}): Promise<Date> {
  const answeredAt = new Date();
  const { resolveTenantSeasonEnd } = await import('../compliance/seasonalRetention');
  const retainUntil = await resolveTenantSeasonEnd(answeredAt);
  // The return and the signer are inside the sealed text, so a row copied to another return does not open.
  const sealed = JSON.stringify(
    cipher().encrypt(JSON.stringify({ returnId: input.ret.id, role: input.role, answers: input.answers })),
  );
  await db.execute(sql`
    INSERT INTO jawn_vita_efile_diy.return_client_answers
      (id, tenant_id, federal_return_id, signer_role, answered_by, answers_encrypted, answered_at, retain_until)
    VALUES (${`ans_${randomBytes(ID_BYTES).toString('hex')}`}, ${input.ret.tenantId}, ${input.ret.id}, ${input.role},
      ${input.userId}, ${sealed}::jsonb, ${answeredAt.toISOString()}, ${retainUntil.toISOString()})
    ON CONFLICT (federal_return_id, signer_role) DO UPDATE SET
      answered_by = EXCLUDED.answered_by,
      answers_encrypted = EXCLUDED.answers_encrypted,
      answered_at = EXCLUDED.answered_at,
      retain_until = EXCLUDED.retain_until`);
  return answeredAt;
}

/** Answers that open, belong to this return and were given by the person who is that signer now. */
async function readClientAnswers(
  ret: Pick<FederalTaxReturn, 'id' | 'taxpayerUserId' | 'spouseUserId'>,
): Promise<StoredAnswer[]> {
  const found = await rows(sql`
    SELECT signer_role, answered_by, answers_encrypted, answered_at
      FROM jawn_vita_efile_diy.return_client_answers WHERE federal_return_id = ${ret.id}`);
  if (found.length === 0) return [];
  const box = cipher();
  return found.flatMap(row => {
    const role = row.signer_role as SignerRole;
    const signer = role === 'taxpayer' ? ret.taxpayerUserId : ret.spouseUserId;
    if (!signer || signer !== row.answered_by) return [];
    const text = box.decrypt(row.answers_encrypted);
    if (text === null) return [];
    const opened = JSON.parse(text) as { returnId: string; role: SignerRole; answers: ClientAnswers2026 };
    if (opened.returnId !== ret.id || opened.role !== role) return [];
    return [{ role, answeredBy: String(row.answered_by), answeredAt: new Date(String(row.answered_at)), answers: opened.answers }];
  });
}

/** The filer's Schedule 3-A answer for the calculation, or undefined while it is missing. */
export async function refundedCreditAnswerFor(
  ret: Pick<FederalTaxReturn, 'id' | 'taxpayerUserId' | 'spouseUserId'>,
): Promise<RefundedCreditAnswer | undefined> {
  const filer = (await readClientAnswers(ret)).find(answer => answer.role === 'taxpayer')?.answers;
  if (!filer?.receiveFederalPublicBenefit) return undefined;
  if (filer.receiveFederalPublicBenefit === 'no') return { receive: false };
  return filer.eligibleForFederalPublicBenefit === undefined
    ? undefined
    : { receive: true, eligible: filer.eligibleForFederalPublicBenefit === 'yes' };
}

type ReturnForStatus = Pick<
  FederalTaxReturn,
  'id' | 'taxYear' | 'filingStatus' | 'taxpayerUserId' | 'spouseUserId' | 'form1040Data'
>;

/** Who has answered what is asked now. An answer from before Schedule 3-A applied does not count for the filer. */
export async function clientQuestionsStatus(
  ret: ReturnForStatus,
  viewerUserId: string | null,
): Promise<ClientQuestionsStatus> {
  const figures = storedForm1040For2026(ret.form1040Data);
  const asksAboutRefundedCredits = Boolean(figures?.schedule3A.ruleInForce && figures.schedule3A.refundedPart > 0);
  const answers = await readClientAnswers(ret);
  const signer = (role: SignerRole, userId: string | null) => {
    const given = answers.find(answer => answer.role === role);
    const complete =
      given && !(role === 'taxpayer' && asksAboutRefundedCredits && !given.answers.receiveFederalPublicBenefit);
    return { role, answeredAt: complete ? given.answeredAt.toISOString() : null, accountLinked: Boolean(userId) };
  };
  return {
    taxYear: ret.taxYear,
    calculated: figures !== null,
    asksAboutRefundedCredits,
    refundedPart: figures?.schedule3A.refundedPart ?? 0,
    signers: [
      signer('taxpayer', ret.taxpayerUserId),
      ...(ret.filingStatus === 'married_joint' ? [signer('spouse', ret.spouseUserId)] : []),
    ],
    viewer:
      viewerUserId === null
        ? null
        : viewerUserId === ret.taxpayerUserId
          ? 'taxpayer'
          : viewerUserId === ret.spouseUserId
            ? 'spouse'
            : null,
  };
}

export interface AnswerSeal {
  role: SignerRole;
  answeredAt: string;
  seal: string;
}

/** A keyed seal over each person's answers. It changes with the answers and shows nothing about them. */
export async function clientAnswerSeals(
  ret: Pick<FederalTaxReturn, 'id' | 'taxpayerUserId' | 'spouseUserId'>,
): Promise<AnswerSeal[]> {
  const key = deriveIntegrityKey('return-client-answers');
  return (await readClientAnswers(ret))
    .sort((a, b) => b.role.localeCompare(a.role))
    .map(({ role, answeredAt, answers }) => {
      const at = answeredAt.toISOString();
      const seal = createHmac('sha256', key).update(JSON.stringify([ret.id, role, at, answers])).digest('hex');
      return { role, answeredAt: at, seal };
    });
}

/** Seasonal deletion job: removes answers whose season is over. */
export async function purgeExpiredClientAnswers(now: Date): Promise<number> {
  return (
    await rows(sql`DELETE FROM jawn_vita_efile_diy.return_client_answers WHERE retain_until <= ${now.toISOString()} RETURNING id`)
  ).length;
}
