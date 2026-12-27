import type { AutonomyMode, CaseData, Fault, RunDetail } from '@reviewer/shared';
import { MockProvider } from '../src/ai/mockProvider';
import type { AiProvider } from '../src/ai/provider';
import type { Limits } from '../src/config';
import { Repository } from '../src/db/repository';
import { sampleCases } from '../src/db/samples';
import { Supervisor } from '../src/orchestrator/supervisor';

const LIMITS: Limits = { agentTimeoutMs: 100, maxAttempts: 3, retryBaseDelayMs: 1, runDeadlineMs: 5_000 };

export function sample(title: string): CaseData {
  const found = sampleCases().find((s) => s.title === title);
  if (!found) throw new Error(`No sample called ${title}`);
  return found.data;
}

export function setup(options: { provider?: AiProvider; limits?: Partial<Limits>; automaticDecisionsAllowed?: boolean } = {}) {
  const repository = new Repository(':memory:');
  const supervisor = new Supervisor(repository, options.provider ?? new MockProvider(0), { ...LIMITS, ...options.limits }, options.automaticDecisionsAllowed ?? true);
  const review = async (data: CaseData, mode: AutonomyMode = 'exception_only', fault: Fault | null = null): Promise<RunDetail> => {
    const caseId = repository.createCase('Test case', data);
    const { runId, done } = supervisor.start(caseId, { mode, fault });
    await done;
    return repository.getRun(runId);
  };
  return { repository, supervisor, review };
}

export const attempts = (run: RunDetail, agent: string) => run.executions.filter((e) => e.agent === agent);
