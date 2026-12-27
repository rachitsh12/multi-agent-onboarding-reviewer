import { z } from 'zod';
import {
  agentNameSchema,
  type AgentName,
  type AgentOutputs,
  type Handoff,
  type RecommendationOutput,
  type RecommendationValue,
} from './agents';
import type { CaseData } from './case';

export const autonomyModeSchema = z.enum(['approval_required', 'exception_only']);
export type AutonomyMode = z.infer<typeof autonomyModeSchema>;

export type RunStatus = 'PENDING' | 'RUNNING' | 'AWAITING_HUMAN' | 'COMPLETED' | 'FAILED' | 'SUPERSEDED';

/** The only legal state changes. Anything else is rejected by the repository. */
export const RUN_TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  PENDING: ['RUNNING', 'FAILED'],
  RUNNING: ['AWAITING_HUMAN', 'COMPLETED', 'FAILED'],
  AWAITING_HUMAN: ['COMPLETED', 'SUPERSEDED'],
  COMPLETED: [],
  FAILED: [],
  SUPERSEDED: [],
};

/** Demo-only fault injection, so failure handling can be shown on demand. */
export const faultSchema = z.object({
  agent: agentNameSchema,
  kind: z.enum(['fail_once', 'always_fail', 'malformed_output', 'timeout']),
});
export type Fault = z.infer<typeof faultSchema>;

export const startRunSchema = z.object({
  mode: autonomyModeSchema,
  fault: faultSchema.nullable().default(null),
});
export type StartRunRequest = z.input<typeof startRunSchema>;

export const humanDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  /** The person's own judgement of the applicant, required on every case. */
  authenticity: z.enum(['genuine', 'fake']),
  reviewer: z.string().trim().min(2).max(100),
  note: z.string().trim().min(5).max(1000),
});
export type HumanDecisionRequest = z.infer<typeof humanDecisionSchema>;

export interface PolicyRule {
  id: string;
  description: string;
  passed: boolean;
  detail: string;
}

export interface PolicyDecision {
  disposition: 'auto_execute' | 'human_review';
  rules: PolicyRule[];
  /** Descriptions of the rules that failed; empty when auto-executing. */
  reasons: string[];
}

export interface RunOutcome {
  recommendation: RecommendationOutput;
  /** 'supervisor_fallback' when the Recommendation Agent could not deliver. */
  source: 'recommendation_agent' | 'supervisor_fallback';
  policy: PolicyDecision;
}

export type SpecialistReports = {
  [K in Exclude<AgentName, 'recommendation'>]: Handoff<AgentOutputs[K]>;
};

export interface AgentExecution {
  id: number;
  agent: AgentName;
  round: number;
  attempt: number;
  status: 'succeeded' | 'failed';
  provider: string;
  input: unknown;
  output: unknown;
  error: string | null;
  startedAt: string;
  durationMs: number;
}

export type TraceEventType =
  | 'run_created'
  | 'run_started'
  | 'agent_started'
  | 'agent_succeeded'
  | 'agent_attempt_failed'
  | 'agent_unavailable'
  | 'handoff'
  | 'follow_up_granted'
  | 'fallback_used'
  | 'policy_evaluated'
  | 'human_decision'
  | 'action_executed'
  | 'run_status_changed';

export interface TraceEvent {
  id: number;
  type: TraceEventType;
  actor: string;
  message: string;
  at: string;
}

export interface HumanDecision extends Omit<HumanDecisionRequest, 'authenticity'> {
  /** Null only for decisions recorded before this question existed. */
  authenticity: HumanDecisionRequest['authenticity'] | null;
  decidedAt: string;
  agreedWithAi: boolean | null;
}

export interface ExecutedAction {
  type: 'OPEN_ACCOUNT' | 'DECLINE_APPLICATION';
  reference: string;
  authorisedBy: string;
  executedAt: string;
}

export interface RunSummary {
  id: string;
  caseId: string;
  mode: AutonomyMode;
  fault: Fault | null;
  status: RunStatus;
  recommendation: RecommendationValue | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface RunDetail extends RunSummary {
  reports: SpecialistReports | null;
  outcome: RunOutcome | null;
  error: string | null;
  executions: AgentExecution[];
  trace: TraceEvent[];
  humanDecision: HumanDecision | null;
  action: ExecutedAction | null;
}

export interface CaseSummary {
  id: string;
  title: string;
  customerName: string;
  customerType: CaseData['customerType'];
  createdAt: string;
  latestRun: RunSummary | null;
}

export interface CaseDetail {
  id: string;
  title: string;
  data: CaseData;
  createdAt: string;
  runs: RunSummary[];
  action: ExecutedAction | null;
}

export interface AgentCard {
  name: AgentName;
  title: string;
  goal: string;
  role: string;
  receives: string;
  returns: string;
}

export interface AppConfig {
  provider: string;
  faultInjectionEnabled: boolean;
  /** False while the human guardrail is on, which is the default. */
  automaticDecisionsAllowed: boolean;
  agents: AgentCard[];
}

/** Evidence used to decide whether autonomy may be widened. */
export interface AutonomyMetrics {
  autoExecuted: number;
  humanDecisions: number;
  comparable: number;
  agreements: number;
}
