import { setTimeout as sleep } from 'node:timers/promises';
import type { Fault } from '@reviewer/shared';
import type { AiProvider, AiRequest } from './provider';

/** Demo/test decorator that makes one agent misbehave. The agents and supervisor are unaware of it. */
export class FaultInjectingProvider implements AiProvider {
  readonly name: string;
  constructor(private readonly inner: AiProvider, private readonly fault: Fault) {
    this.name = `${inner.name}+fault`;
  }

  async generate(request: AiRequest): Promise<unknown> {
    if (request.agent !== this.fault.agent) return this.inner.generate(request);
    switch (this.fault.kind) {
      case 'fail_once':
        if (request.attempt === 1) throw new Error('Simulated temporary provider error');
        return this.inner.generate(request);
      case 'always_fail':
        throw new Error('Simulated provider outage');
      case 'malformed_output':
        return { summary: 'Simulated answer with required fields missing' };
      case 'timeout':
        await sleep(2 ** 30, undefined, { signal: request.signal });
        return null;
    }
  }
}
