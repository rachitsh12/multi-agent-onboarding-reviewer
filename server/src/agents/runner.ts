import { setTimeout as sleep } from 'node:timers/promises';
import type { AgentInputs, AgentName, AgentOutputs, Handoff } from '@reviewer/shared';
import { z } from 'zod';
import type { AiProvider } from '../ai/provider';
import type { Limits } from '../config';
import type { Repository } from '../db/repository';
import { buildSystemPrompt, type AgentDefinition } from './definition';

export interface RunnerContext {
  runId: string;
  provider: AiProvider;
  repository: Repository;
  limits: Limits;
  /** Aborts when the whole run passes its deadline. */
  runSignal: AbortSignal;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Rejects as soon as the signal aborts, even if the provider ignores it. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal, reason: () => string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error(reason()));
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, (error: unknown) => reject(signal.aborted ? new Error(reason()) : error))
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * Runs one agent: validate input, call the model, validate and verify the answer, retry with
 * feedback, record every attempt. Agent failure is a value ("unavailable"), not an exception.
 */
export async function runAgent<K extends AgentName>(
  agent: AgentDefinition<K>, rawInput: AgentInputs[K], round: number, ctx: RunnerContext,
): Promise<Handoff<AgentOutputs[K]>> {
  const { repository, runId, limits, provider, runSignal } = ctx;
  const input = agent.inputSchema.parse(rawInput);
  const outputJsonSchema = z.toJSONSchema(agent.outputSchema);
  let lastError = 'Run deadline exceeded';

  for (let attempt = 1; attempt <= limits.maxAttempts && !runSignal.aborted; attempt++) {
    const startedAt = new Date();
    repository.addTrace(runId, 'agent_started', agent.name, `Round ${round}, attempt ${attempt} of ${limits.maxAttempts}`);
    let raw: unknown = null;
    let failure: string | null = null;
    let output: AgentOutputs[K] | null = null;

    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), limits.agentTimeoutMs);
    try {
      const signal = AbortSignal.any([timer.signal, runSignal]);
      const call = provider.generate({
        agent: agent.name, systemPrompt: buildSystemPrompt(agent), input, outputJsonSchema, attempt,
        previousError: attempt > 1 ? lastError : null, signal,
      });
      raw = await untilAborted(call, signal, () =>
        runSignal.aborted ? 'Run deadline exceeded' : `Timed out after ${limits.agentTimeoutMs} ms`,
      );
      const parsed = agent.outputSchema.safeParse(raw);
      if (!parsed.success) {
        failure = `Invalid output: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`;
      } else {
        const problems = agent.verify(input, parsed.data);
        if (problems.length > 0) failure = `Output failed verification: ${problems.join('; ')}`;
        else output = parsed.data;
      }
    } catch (error) {
      failure = messageOf(error);
    } finally {
      clearTimeout(timeout);
    }

    const durationMs = Date.now() - startedAt.getTime();
    repository.addExecution(runId, {
      agent: agent.name, round, attempt, status: output ? 'succeeded' : 'failed', provider: provider.name,
      input, output: output ?? raw, error: failure, startedAt: startedAt.toISOString(), durationMs,
    });
    if (output) {
      repository.addTrace(runId, 'agent_succeeded', agent.name, `Valid output in ${durationMs} ms`);
      return { status: 'ok', agent: agent.name, output };
    }
    lastError = failure ?? 'Unknown failure';
    repository.addTrace(runId, 'agent_attempt_failed', agent.name, lastError);
    if (attempt < limits.maxAttempts) {
      await sleep(limits.retryBaseDelayMs * 2 ** (attempt - 1), undefined, { signal: runSignal }).catch(() => {});
    }
  }

  repository.addTrace(runId, 'agent_unavailable', agent.name, `Gave up: ${lastError}`);
  return { status: 'unavailable', agent: agent.name, reason: lastError };
}
