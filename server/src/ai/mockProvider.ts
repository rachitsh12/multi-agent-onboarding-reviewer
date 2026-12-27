import { setTimeout as sleep } from 'node:timers/promises';
import type { AgentInputs, AgentName } from '@reviewer/shared';
import { mockReasoning } from './mockReasoning';
import type { AiProvider, AiRequest } from './provider';

export class MockProvider implements AiProvider {
  readonly name = 'mock';
  constructor(private readonly latencyMs: number) {}

  async generate({ agent, input, signal }: AiRequest): Promise<unknown> {
    await sleep(this.latencyMs, undefined, { signal });
    return this.reason(agent, input);
  }

  /** The runner validated `input` against this agent's schema, which makes the cast safe. */
  private reason<K extends AgentName>(agent: K, input: unknown): unknown {
    return mockReasoning[agent](input as AgentInputs[K]);
  }
}
