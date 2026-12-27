import type {
  AppConfig, AutonomyMetrics, CaseDetail, CaseSummary, CreateCaseRequest, HumanDecisionRequest, RunDetail, StartRunRequest,
} from '@reviewer/shared';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error;
    throw new Error(message ?? 'The server could not be reached. Check that the API is running.');
  }
  return data as T;
}

export const api = {
  config: () => request<AppConfig>('/config'),
  metrics: () => request<AutonomyMetrics>('/metrics'),
  samples: () => request<CreateCaseRequest[]>('/samples'),
  cases: () => request<CaseSummary[]>('/cases'),
  case: (id: string) => request<CaseDetail>(`/cases/${id}`),
  createCase: (body: CreateCaseRequest) => request<CaseDetail>('/cases', body),
  run: (id: string) => request<RunDetail>(`/runs/${id}`),
  startRun: (caseId: string, body: StartRunRequest) => request<RunDetail>(`/cases/${caseId}/runs`, body),
  decide: (runId: string, body: HumanDecisionRequest) => request<RunDetail>(`/runs/${runId}/decision`, body),
};
