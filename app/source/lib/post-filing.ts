import { api, errorMessage } from './api';

export interface PFCase {
  id: string;
  returnId: string;
  taxpayerUserId: string;
  category: string;
  status: string;
  priority: string;
  summary: string;
  description?: string;
  languageCode: string;
  dueAt?: string;
  assignedToUserId?: string;
  escalatedAt?: string;
  escalationReason?: string;
  resolvedAt?: string;
  resolutionCode?: string;
  resolutionSummary?: string;
  retentionDeadline?: string;
  legalHold: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PFEvent {
  id: string;
  eventType: string;
  actorUserId: string;
  publicMessage?: string;
  createdAt: string;
}

export interface PFAssignee {
  id: string;
  name?: string;
  email?: string;
}

export interface CasesResponse {
  cases: PFCase[];
  summary?: Record<string, any>;
}

export interface CaseDetailResponse {
  case: PFCase;
  events: PFEvent[];
  assignees?: PFAssignee[];
}

export async function getCases(): Promise<CasesResponse> {
  return api.get<CasesResponse>('/api/post-filing/cases');
}

export async function createCase(data: {
  returnId?: string;
  taxpayerUserId?: string;
  category: string;
  summary: string;
  description?: string;
  dueAt?: string;
  languageCode?: string;
}): Promise<PFCase> {
  return api.post<PFCase>('/api/post-filing/cases', data);
}

export async function getCaseDetail(id: string): Promise<CaseDetailResponse> {
  return api.get<CaseDetailResponse>(`/api/post-filing/cases/${id}`);
}

export async function updateCase(
  id: string,
  updates: Partial<{
    status: string;
    priority: string;
    dueAt: string;
    assignedToUserId: string;
    escalationReason: string;
    resolutionCode: string;
    resolutionSummary: string;
    legalHold: boolean;
  }>
): Promise<PFCase> {
  return api.patch<PFCase>(`/api/post-filing/cases/${id}`, updates);
}

export async function addCaseNote(
  id: string,
  data: { note: string; visibility: string }
): Promise<void> {
  return api.post<void>(`/api/post-filing/cases/${id}/notes`, data);
}

export async function getReport(): Promise<any> {
  return api.get<any>('/api/post-filing/report');
}

export async function getReadiness(): Promise<any> {
  return api.get<any>('/api/post-filing/readiness');
}
