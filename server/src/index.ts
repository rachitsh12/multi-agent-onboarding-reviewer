import { MockProvider } from './ai/mockProvider';
import { createApp } from './app';
import { config } from './config';
import { Repository } from './db/repository';
import { sampleCases } from './db/samples';
import { Supervisor } from './orchestrator/supervisor';

const repository = new Repository(config.databasePath);
if (repository.countCases() === 0) {
  for (const sample of sampleCases()) repository.createCase(sample.title, sample.data);
}
const provider = new MockProvider(config.mockLatencyMs);
const supervisor = new Supervisor(repository, provider, config.limits, config.automaticDecisionsAllowed);
supervisor.recoverInterruptedRuns();

// Bound to localhost because this demo has no authentication.
createApp({
  repository, supervisor, providerName: provider.name,
  faultInjectionEnabled: config.faultInjectionEnabled, automaticDecisionsAllowed: config.automaticDecisionsAllowed,
})
  .listen(config.port, '127.0.0.1', () => console.log(`API listening on http://localhost:${config.port}`));
