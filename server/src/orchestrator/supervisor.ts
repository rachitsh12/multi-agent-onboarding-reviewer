import type {
  AgentName, CaseData, Handoff, HumanDecisionRequest, RecommendationOutput, RunOutcome, SpecialistReports, StartRunRequest,
} from '@reviewer/shared';
import { executeAction } from '../actions/executor';
import { agents } from '../agents/registry';
import { runAgent, type RunnerContext } from '../agents/runner';
import { FaultInjectingProvider } from '../ai/faultInjection';
import type { AiProvider } from '../ai/provider';
import type { Limits } from '../config';
import type { Repository } from '../db/repository';
import { ConflictError } from '../errors';
import { evaluatePolicy, humanDecisionBlock } from '../policy/policyGate';

/** How many times agents may ask for a colleague's work to be redone. Bounds the collaboration loop. */
const FOLLOW_UP_BUDGET = 1;

export class Supervisor {
  constructor(
    private readonly repository: Repository,
    private readonly provider: AiProvider,
    private readonly limits: Limits,
    private readonly automaticDecisionsAllowed: boolean,
  ) {}

  /** Creates the run and returns at once; `done` settles when the workflow stops. */
  start(caseId: string, { mode, fault = null }: StartRunRequest): { runId: string; done: Promise<void> } {
    const { repository } = this;
    if (mode === 'exception_only' && !this.automaticDecisionsAllowed) {
      throw new ConflictError('The human guardrail is on: a person must decide every case');
    }
    const runId = repository.transaction(() => {
      const existing = repository.getCase(caseId);
      if (existing.action) throw new ConflictError('This case has already been actioned');
      if (existing.runs.some((r) => r.status === 'PENDING' || r.status === 'RUNNING')) throw new ConflictError('A review is already in progress');
      for (const run of existing.runs.filter((r) => r.status === 'AWAITING_HUMAN')) repository.transition(run.id, 'AWAITING_HUMAN', 'SUPERSEDED');
      const id = repository.createRun(caseId, mode, fault);
      repository.addTrace(id, 'run_created', 'supervisor', `Mode: ${mode}${fault ? `; simulating ${fault.kind} in ${fault.agent}` : ''}`);
      return id;
    });
    const provider = fault ? new FaultInjectingProvider(this.provider, fault) : this.provider;
    return { runId, done: this.execute(runId, caseId, provider) };
  }

  private async execute(runId: string, caseId: string, provider: AiProvider): Promise<void> {
    const { repository, limits } = this;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), limits.runDeadlineMs);
    try {
      const caseData = repository.getCase(caseId).data;
      const reviewDate = new Date().toISOString().slice(0, 10);
      repository.transition(runId, 'PENDING', 'RUNNING');
      repository.addTrace(runId, 'run_started', 'supervisor', 'Assigning first-line agents in parallel');

      const ctx: RunnerContext = { runId, provider, repository, limits, runSignal: deadline.signal };
      const reports = await this.collectReports(caseData, reviewDate, ctx);
      const { recommendation, source } = await this.recommend(reports, ctx);

      const policy = evaluatePolicy({
        mode: repository.getRun(runId).mode, automaticDecisionsAllowed: this.automaticDecisionsAllowed,
        caseData, reports, recommendation, reviewDate,
      });
      const outcome: RunOutcome = { recommendation, source, policy };

      repository.transaction(() => {
        repository.saveOutcome(runId, reports, outcome);
        repository.addTrace(runId, 'policy_evaluated', 'policy_gate',
          policy.disposition === 'auto_execute' ? 'All rules passed: automatic execution authorised' : `Human review needed. Rules not met: ${policy.reasons.join('; ')}`);
        if (policy.disposition === 'auto_execute') {
          executeAction(repository, caseId, runId, { by: 'policy', decision: 'approve' });
          repository.transition(runId, 'RUNNING', 'COMPLETED');
        } else {
          repository.transition(runId, 'RUNNING', 'AWAITING_HUMAN');
        }
      });
    } catch (error) {
      console.error(`Run ${runId} failed`, error);
      this.markFailed(runId, 'Internal workflow error; no action was taken');
    } finally {
      clearTimeout(timer);
    }
  }

  private async collectReports(data: CaseData, reviewDate: string, ctx: RunnerContext): Promise<SpecialistReports> {
    // Each agent receives only the part of the case it needs.
    const identityInput = {
      declaredName: data.profile.fullName,
      declaredDateOfBirth: data.profile.dateOfBirth,
      declaredAddress: data.address,
      nationality: data.profile.nationality,
      identity: data.identity,
      documents: data.documents,
      followUpQuestion: null as string | null,
    };
    const [completeness, firstIdentity] = await Promise.all([
      runAgent(agents.document_completeness, {
        reviewDate,
        customerType: data.customerType,
        employmentStatus: data.employment.status,
        identityExpiryDate: data.identity.expiryDate,
        documents: data.documents,
      }, 1, ctx),
      runAgent(agents.identity_consistency, identityInput, 1, ctx),
    ]);
    let identity = firstIdentity;

    const assessRisk = (round: number) => {
      this.traceHandoff(ctx, [completeness, identity], 'risk_indicator');
      return runAgent(agents.risk_indicator, {
        customerType: data.customerType,
        nationality: data.profile.nationality,
        countryOfResidence: data.address.country,
        employment: data.employment,
        indicators: data.riskIndicators,
        completeness,
        identity,
        mayRequestFollowUp: round <= FOLLOW_UP_BUDGET,
      }, round, ctx);
    };

    let round = 1;
    let risk = await assessRisk(round);
    while (risk.status === 'ok' && risk.output.followUp && round <= FOLLOW_UP_BUDGET) {
      const { question, target } = risk.output.followUp;
      ctx.repository.addTrace(ctx.runId, 'follow_up_granted', 'supervisor', `risk_indicator asks ${target}: ${question}`);
      round += 1;
      const answer = await runAgent(agents.identity_consistency, { ...identityInput, followUpQuestion: question }, round, ctx);
      if (answer.status === 'unavailable') break; // Keep the first report; the open concern still counts against approval.
      identity = answer;
      risk = await assessRisk(round);
    }
    return { document_completeness: completeness, identity_consistency: identity, risk_indicator: risk };
  }

  private async recommend(reports: SpecialistReports, ctx: RunnerContext): Promise<Pick<RunOutcome, 'recommendation' | 'source'>> {
    this.traceHandoff(ctx, Object.values(reports), 'recommendation');
    const result = await runAgent(agents.recommendation, {
      completeness: reports.document_completeness,
      identity: reports.identity_consistency,
      risk: reports.risk_indicator,
    }, 1, ctx);
    if (result.status === 'ok') return { recommendation: result.output, source: 'recommendation_agent' };

    const fallback: RecommendationOutput = {
      recommendation: 'refer',
      rationale: `The Recommendation Agent could not deliver (${result.reason}). The supervisor refers the case to a person by default.`,
      confidence: 0,
      authenticity: { assessment: 'uncertain', explanation: 'No AI assessment was made. Judge this from the specialist reports.' },
      basis: [],
      nextSteps: ['Review the specialist reports directly', 'Re-run the review once the agent is available'],
    };
    ctx.repository.addTrace(ctx.runId, 'fallback_used', 'supervisor', 'No AI recommendation available; defaulting to refer');
    return { recommendation: fallback, source: 'supervisor_fallback' };
  }

  private traceHandoff(ctx: RunnerContext, from: Handoff<unknown>[], to: AgentName): void {
    const parts = from.map((h) => `${h.agent} (${h.status})`).join(', ');
    ctx.repository.addTrace(ctx.runId, 'handoff', 'supervisor', `${parts} → ${to}`);
  }

  decide(runId: string, request: HumanDecisionRequest): void {
    const { repository } = this;
    repository.transaction(() => {
      const run = repository.getRun(runId);
      if (run.status !== 'AWAITING_HUMAN') throw new ConflictError(`Run is ${run.status}, not awaiting a decision`);
      const block = humanDecisionBlock(repository.getCase(run.caseId).data, request);
      if (block) throw new ConflictError(block);

      const agreedWithAi = run.recommendation === null || run.recommendation === 'refer' ? null : run.recommendation === request.decision;
      repository.addHumanDecision(runId, { ...request, agreedWithAi, decidedAt: new Date().toISOString() });
      repository.addTrace(runId, 'human_decision', `human:${request.reviewer}`, `Judged ${request.authenticity}; ${request.decision}: ${request.note}`);
      executeAction(repository, run.caseId, runId, { by: 'human', reviewer: request.reviewer, decision: request.decision });
      repository.transition(runId, 'AWAITING_HUMAN', 'COMPLETED');
    });
  }

  /** Runs cut off by a restart are closed as failed, so they never stay active forever. */
  recoverInterruptedRuns(): void {
    for (const status of ['PENDING', 'RUNNING'] as const) {
      for (const id of this.repository.listRunIdsByStatus(status)) this.markFailed(id, 'Interrupted by a server restart; run the review again');
    }
  }

  private markFailed(runId: string, reason: string): void {
    const { status } = this.repository.getRun(runId);
    if (status === 'PENDING' || status === 'RUNNING') this.repository.transition(runId, status, 'FAILED', reason);
  }
}
