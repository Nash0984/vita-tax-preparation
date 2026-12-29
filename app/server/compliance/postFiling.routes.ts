import { containsPersonalDetails, PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import { Router } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { db } from '../platform/db';
import { requireAuth } from '../identity/auth';
import { operationalEvidence, postFilingCaseEvents, postFilingCases, users } from '@shared/schema';
import { recordRequiredAudit, recordRequiredDenialAudit } from './audit';
import { authorizeReturn, authContextFromRequest } from '../filing/returnAccess';
import { requireProductTenantId } from '../platform/tenantContext';

const router = Router();
router.use(requireAuth);
const categories = ['amendment','irs_notice','state_notice','refund_delay','payment_problem','identity_theft_fraud','filing_deadline','other'] as const;
const statuses = ['open','waiting_for_taxpayer','in_review','escalated','resolved','closed'] as const;
const roles = {
  coordinator: ['vita_site_coordinator','admin'],
  progress: ['vita_preparer','vita_quality_reviewer','vita_site_coordinator','admin'],
};
const plainText = (field: z.ZodString) =>
  field.refine((value) => !containsPersonalDetails(value), { error: PERSONAL_DETAILS_MESSAGE });
const caseInput = z.object({
  taxpayerUserId: z.string().min(1).optional(),
  returnId: z.string().min(1).nullable().optional(),
  category: z.enum(categories), summary: plainText(z.string().trim().min(1).max(500)),
  description: plainText(z.string().trim().max(10000)).optional(), languageCode: z.string().trim().min(2).max(16).default('en'),
  priority: z.enum(['low','normal','high','urgent']).default('normal'), dueAt: z.coerce.date().nullable().optional(),
});
const updateInput = z.object({
  status: z.enum(statuses).optional(), priority: z.enum(['low','normal','high','urgent']).optional(),
  assignedToUserId: z.string().min(1).nullable().optional(), dueAt: z.coerce.date().nullable().optional(),
  escalationReason: plainText(z.string().trim().max(500)).optional(), resolutionCode: z.string().trim().max(64).optional(),
  resolutionSummary: plainText(z.string().trim().max(500)).optional(),
  summary: plainText(z.string().trim().min(1).max(500)).optional(),
  description: plainText(z.string().trim().min(1).max(10000)).optional(),
  legalHold: z.boolean().optional(),
}).strict();
const noteInput = z.object({ note: plainText(z.string().trim().min(1).max(2000)), visibility: z.enum(['public','internal']) });
function tenant(req: any) { return requireProductTenantId(req.tenant?.tenantId); }
function fail(statusCode: number, message: string, code?: string): never {
  throw Object.assign(new Error(message), {
    statusCode,
    code: code ?? (statusCode === 404 ? 'NOT_FOUND' : statusCode === 403 ? 'FORBIDDEN' : statusCode === 409 ? 'CONFLICT' : 'INVALID_INPUT'),
  });
}
/** A refused field names the rule, not the text. Everything else keeps the generic message. */
function invalid(error: z.ZodError, generic: string): never {
  const personal = error.issues.some((issue) => issue.message === PERSONAL_DETAILS_MESSAGE);
  return fail(400, personal ? PERSONAL_DETAILS_MESSAGE : generic, personal ? 'PERSONAL_DETAILS' : undefined);
}
async function getCase(req: any, id: string) {
  const rows = await db.select().from(postFilingCases).where(and(eq(postFilingCases.id,id),eq(postFilingCases.tenantId,tenant(req))));
  const item = rows[0];
  if (!item || (req.user.role === 'taxpayer' && item.taxpayerUserId !== req.user.id) ||
       (['vita_preparer','vita_quality_reviewer'].includes(req.user.role) && item.assignedToUserId !== req.user.id)) fail(404,'Case not found');
  return item;
}
async function event(req: any, caseId: string, eventType: string, note?: string, visible = false) {
  const id = nanoid();
  await db.insert(postFilingCaseEvents).values({ id, tenantId: tenant(req), caseId, actorUserId: req.user.id, eventType, safeNote: note ?? null, taxpayerVisible: visible });
  await recordRequiredAudit({ tenantId: tenant(req), userId: req.user.id, action: `post_filing_case.${eventType}`, resourceType: 'post_filing_case', resourceId: caseId, details: { eventId: id, taxpayerVisible: visible }, useExistingTransaction: true });
}
function can(req: any, list: string[]) { return list.includes(req.user.role); }

router.get('/cases', async (req,res,next) => { try {
  const where = req.user!.role === 'taxpayer' ? and(eq(postFilingCases.tenantId,tenant(req)),eq(postFilingCases.taxpayerUserId,req.user!.id)) :
    ['vita_preparer','vita_quality_reviewer'].includes(req.user!.role) ? and(eq(postFilingCases.tenantId,tenant(req)),eq(postFilingCases.assignedToUserId,req.user!.id)) : eq(postFilingCases.tenantId,tenant(req));
  const cases = await db.select().from(postFilingCases).where(where);
  res.json({
    cases: cases.map((item) => ({ ...item, returnId: item.federalReturnId, summary: item.safeSummary, description: item.safeDescription })),
    summary: {
      total: cases.length,
      open: cases.filter((item) => !['resolved', 'closed'].includes(item.status)).length,
      overdue: cases.filter((item) => item.dueAt && item.dueAt < new Date() && !['resolved', 'closed'].includes(item.status)).length,
    },
  });
} catch(e){next(e);} });
router.post('/cases', async (req,res,next) => { try {
  const parsed = caseInput.safeParse(req.body); if(!parsed.success) invalid(parsed.error,'Invalid case input');
  const input = parsed.data;
  let taxpayerUserId = req.user!.role === 'taxpayer' ? req.user!.id : input.taxpayerUserId;
  if (!input.returnId && req.user!.role !== 'taxpayer' && !['vita_site_coordinator','admin'].includes(req.user!.role)) fail(403, 'Only coordinators may create unlinked cases');
  if (input.category === 'amendment' && !input.returnId) fail(400, 'Amendment cases require a return');
  if (['irs_notice','state_notice','filing_deadline'].includes(input.category) && !input.dueAt) fail(400, 'This category requires dueAt');
  if (input.returnId) {
    const ret = await authorizeReturn(authContextFromRequest(req), input.returnId, {
      action: 'post_filing_case.create',
      roles: ['vita_site_coordinator', 'admin'],
      allowTaxpayerOwner: true,
    });
    taxpayerUserId = ret.taxpayerUserId ?? undefined;
    if (!taxpayerUserId) fail(409, 'Return has no taxpayer owner');
  }
  if (!taxpayerUserId) fail(400,'taxpayerUserId is required');
  const owner = await db.select({ id: users.id, role: users.role }).from(users)
    .where(and(eq(users.id, taxpayerUserId), eq(users.tenantId, tenant(req))));
  if (!owner[0] || owner[0].role !== 'taxpayer') fail(404, 'Taxpayer not found');
  if (input.returnId) {
    const duplicate = await db.select({ id: postFilingCases.id }).from(postFilingCases).where(and(
      eq(postFilingCases.tenantId, tenant(req)), eq(postFilingCases.federalReturnId, input.returnId),
      eq(postFilingCases.category, input.category), sql`${postFilingCases.status} not in ('resolved','closed')`,
    ));
    if (duplicate[0]) fail(409, 'An active case already exists for this return and category');
  }
  const id=nanoid(); const row=(await db.insert(postFilingCases).values({id,tenantId:tenant(req),taxpayerUserId,federalReturnId:input.returnId??null,category:input.category,safeSummary:input.summary,safeDescription:input.description ?? input.summary,languageCode:input.languageCode,priority:input.priority,dueAt:input.dueAt??null,createdByUserId:req.user!.id}).returning())[0];
  await event(req,id,'created'); res.status(201).json({
    ...row,
    returnId: row.federalReturnId,
    summary: row.safeSummary,
    description: row.safeDescription,
  });
}catch(e){next(e);} });
router.get('/cases/:id', async(req,res,next)=>{try{const item=await getCase(req,req.params.id); const events=await db.select().from(postFilingCaseEvents).where(and(eq(postFilingCaseEvents.tenantId,tenant(req)),eq(postFilingCaseEvents.caseId,item.id))).orderBy(asc(postFilingCaseEvents.createdAt)); const assignees=req.user!.role==='taxpayer'?[]:await db.select({id:users.id,username:users.username,role:users.role}).from(users).where(and(eq(users.tenantId,tenant(req)),sql`${users.role} <> 'taxpayer'`,sql`${users.role} <> 'admin'`)); res.json({case:{...item,returnId:item.federalReturnId,summary:item.safeSummary,description:item.safeDescription},events:(req.user!.role==='taxpayer'?events.filter(e=>e.taxpayerVisible):events).map(e=>({...e,publicMessage:e.taxpayerVisible?e.safeNote:null})),assignees});}catch(e){next(e);}});
router.patch('/cases/:id', async(req,res,next)=>{try{
  const item=await getCase(req,req.params.id); const parsed=updateInput.safeParse(req.body); if(!parsed.success) invalid(parsed.error,'Invalid case update'); const input=parsed.data;
  if(req.user!.role==='taxpayer') fail(403,'Taxpayers cannot update cases');
  if (!can(req, roles.coordinator) && (
    input.priority !== undefined || input.dueAt !== undefined ||
    input.summary !== undefined || input.description !== undefined ||
    input.assignedToUserId !== undefined || input.legalHold !== undefined
  )) fail(403, 'Role cannot modify these case fields');
  if(input.assignedToUserId !== undefined && !can(req,roles.coordinator)) fail(403,'Only coordinators may assign');
  if(input.status==='escalated' && !can(req,roles.coordinator)) fail(403,'Only coordinators may escalate');
  if(input.status==='closed' && !can(req,roles.coordinator)) fail(403,'Only coordinators may close');
  if(input.status==='resolved' && !can(req,roles.progress)) fail(403,'Insufficient role');
  if(input.legalHold !== undefined && !can(req,roles.coordinator)) fail(403,'Only coordinators may set legal hold');
  if (input.assignedToUserId) {
    const assignee = await db.select({ id: users.id, role: users.role }).from(users)
      .where(and(eq(users.id, input.assignedToUserId), eq(users.tenantId, tenant(req))));
    if (!assignee[0] || assignee[0].role === 'taxpayer' || assignee[0].role === 'admin') fail(404, 'Assignee not found');
  }
  if (input.status && !can(req, roles.coordinator) && !['open','waiting_for_taxpayer','in_review','resolved'].includes(input.status)) fail(403, 'Insufficient role');
  if (input.status === 'resolved' && item.assignedToUserId !== req.user!.id) fail(403, 'Resolver must be assigned');
  if (input.status === 'resolved' && item.createdByUserId === req.user!.id) fail(403, 'Resolver must be independent');
  if (input.status === 'resolved' && !['vita_quality_reviewer','vita_site_coordinator','admin'].includes(req.user!.role)) fail(403, 'Role cannot resolve cases');
  if (input.status === 'resolved' && (!input.resolutionCode?.trim() && !item.resolutionCode || !input.resolutionSummary?.trim() && !item.resolutionSummary)) fail(400, 'Resolution code and summary are required');
  const status=input.status??item.status; const patch:any={...input,updatedAt:new Date()};
  if (input.summary !== undefined) { patch.safeSummary = input.summary; delete patch.summary; }
  if (input.description !== undefined) { patch.safeDescription = input.description; delete patch.description; }
  if(status==='escalated'){patch.escalatedAt=new Date(); if(!input.escalationReason && !item.escalationReason) fail(400,'Escalation reason is required');}
  if(status==='resolved' && !item.resolvedAt) patch.resolvedAt=new Date();
  if (status === 'resolved') {
    const valid: Record<string,string[]> = {
      amendment:['amended_return_created','amendment_not_required','referred_out'],
      irs_notice:['response_submitted','no_response_required','referred_out'],
      state_notice:['response_submitted','no_response_required','referred_out'],
      refund_delay:['refund_released','irs_trace_requested','referred_out'],
      payment_problem:['payment_arrangement_confirmed','payment_issue_corrected','referred_out'],
      identity_theft_fraud:['identity_protection_steps_completed','referred_to_irs_identity_support','referred_out'],
      filing_deadline:['filed_by_deadline','extension_confirmed','referred_out'],
      other:['resolved','referred_out'],
    };
    const effectiveCode = input.resolutionCode ?? item.resolutionCode;
    if (!effectiveCode || !valid[item.category]?.includes(effectiveCode)) fail(400, 'Invalid resolution code for category');
  }
  if(status==='closed') patch.closedAt=new Date();
  const row=(await db.update(postFilingCases).set(patch).where(and(eq(postFilingCases.id,item.id),eq(postFilingCases.tenantId,tenant(req)))).returning())[0];
  await event(req,item.id,'updated'); res.json(row);
}catch(e){next(e);}});
router.post('/cases/:id/notes', async(req,res,next)=>{try{const item=await getCase(req,req.params.id); const parsed=noteInput.safeParse(req.body);if(!parsed.success)invalid(parsed.error,'Invalid note');const taxpayerVisible=parsed.data.visibility==='public';if(req.user!.role==='taxpayer'&&!taxpayerVisible)fail(403,'Taxpayer notes must be public');const id=nanoid();const row=(await db.insert(postFilingCaseEvents).values({id,tenantId:tenant(req),caseId:item.id,actorUserId:req.user!.id,eventType:'note',safeNote:parsed.data.note,taxpayerVisible}).returning())[0];await recordRequiredAudit({tenantId:tenant(req),userId:req.user!.id,action:'post_filing_case.note',resourceType:'post_filing_case',resourceId:item.id,details:{eventId:id,taxpayerVisible},useExistingTransaction:true});res.status(201).json(row);}catch(e){next(e);}});
router.get('/cases/:id/history', async(req,res,next)=>{try{const item=await getCase(req,req.params.id);const rows=await db.select().from(postFilingCaseEvents).where(and(eq(postFilingCaseEvents.tenantId,tenant(req)),eq(postFilingCaseEvents.caseId,item.id))).orderBy(asc(postFilingCaseEvents.createdAt));res.json(req.user!.role==='taxpayer'?rows.filter(r=>r.taxpayerVisible):rows);}catch(e){next(e);}});
router.get('/report', async(req,res,next)=>{try{if(!can(req,roles.coordinator))fail(403,'Admin access required');const t=tenant(req);const counts=await db.select({category:postFilingCases.category,status:postFilingCases.status,count:sql<number>`count(*)::int`}).from(postFilingCases).where(eq(postFilingCases.tenantId,t)).groupBy(postFilingCases.category,postFilingCases.status);const avg=await db.select({seconds:sql<number>`coalesce(avg(extract(epoch from (resolved_at-created_at))) ,0)::float`}).from(postFilingCases).where(and(eq(postFilingCases.tenantId,t),sql`resolved_at is not null`));const overdue=await db.select({count:sql<number>`count(*)::int`}).from(postFilingCases).where(and(eq(postFilingCases.tenantId,t),sql`status not in ('resolved','closed') and due_at is not null and due_at < now()`));const eligible=await db.select({count:sql<number>`count(*)::int`}).from(postFilingCases).where(and(eq(postFilingCases.tenantId,t),sql`retention_deadline < now() and legal_hold = false and status in ('resolved','closed')`));const alerts=(await db.select({status:postFilingCases.status,priority:postFilingCases.priority,dueAt:postFilingCases.dueAt,assignedToUserId:postFilingCases.assignedToUserId,escalatedAt:postFilingCases.escalatedAt}).from(postFilingCases).where(and(eq(postFilingCases.tenantId,t),sql`status not in ('resolved','closed')`))).flatMap(x=>{const out:any[]=[];if(x.dueAt&&x.dueAt<new Date()&&x.priority==='urgent')out.push({type:'overdue_urgent',severity:'critical'});if(x.status==='escalated'&&x.escalatedAt&&Date.now()-x.escalatedAt.getTime()>48*3600000)out.push({type:'escalated_age',severity:'high'});if(!x.assignedToUserId)out.push({type:'unassigned_open',severity:'medium'});return out;});res.json({open:counts.filter(x=>!['resolved','closed'].includes(x.status)).reduce((n,x)=>n+x.count,0),overdue:Number(overdue[0]?.count??0),escalated:counts.filter(x=>x.status==='escalated').reduce((n,x)=>n+x.count,0),retentionEligible:Number(eligible[0]?.count??0),byCategory:counts.reduce((o,x)=>(o[x.category]=(o[x.category]??0)+x.count,o),{} as Record<string,number>),averageResolutionSeconds:avg[0]?.seconds??0,alerts});}catch(e){next(e);}});
 router.get('/readiness', async(req,res,next)=>{try{if(!can(req,roles.coordinator))fail(403,'Admin access required');const kinds=['code','database','irs_authorization','backup_restore','retention_authority','accessibility','security'];const rows=await db.select().from(operationalEvidence).where(eq(operationalEvidence.tenantId,tenant(req)));const now=Date.now();const gates=Object.fromEntries(kinds.map(k=>{const r=rows.filter(x=>x.kind===k).sort((a,b)=>b.observedAt.getTime()-a.observedAt.getTime())[0];const valid=Boolean(r&&r.result==='pass'&&r.observedAt.getTime()<=now&&r.expiresAt&&r.expiresAt.getTime()>now&&r.reference?.trim()&&r.digest?.trim());return [k,k==='irs_authorization'?'blocked_external_verification_required':valid?'pass':r?'blocked':'unknown'];}));res.json({ready:false,gates});}catch(e){next(e);}});
router.use(async (error: any, req: any, _res: any, next: any) => {
  try {
    await recordRequiredDenialAudit(req, {
      tenantId: tenant(req),
      userId: req.user?.id,
      action: 'POST_FILING_CASE_REQUEST_DENIED',
      resourceType: 'post_filing_case',
      resourceId: req.params?.id ?? null,
      outcome: (error.statusCode ?? 500) < 500 ? 'denied' : 'failure',
      details: { code: error.code ?? 'INTERNAL_ERROR', method: req.method, path: req.path },
    });
    next(error);
  } catch (auditError) { next(auditError); }
});
export default router;