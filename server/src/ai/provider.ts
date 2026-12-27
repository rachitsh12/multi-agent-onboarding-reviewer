import type { AgentName } from '@reviewer/shared';

export interface AiRequest {
  agent: AgentName;
  /** Built from the agent's goal, role and instructions. */
  systemPrompt: string;
  input: unknown;
  /** JSON Schema of the expected answer, for providers with structured output. */
  outputJsonSchema: unknown;
  attempt: number;
  /** Why the previous attempt was refused, so the model can correct itself. */
  previousError: string | null;
  signal: AbortSignal;
}

/** Returns `unknown` on purpose: model output is untrusted until the agent runner validates it. */
export interface AiProvider {
  readonly name: string;
  generate(request: AiRequest): Promise<unknown>;
}
