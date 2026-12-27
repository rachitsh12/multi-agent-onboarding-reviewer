import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const envSchema = z.object({
  PORT: z.coerce.number().int().default(4000),
  DATABASE_PATH: z.string().min(1).default(fileURLToPath(new URL('../../reviewer.db', import.meta.url))),
  MOCK_LATENCY_MS: z.coerce.number().int().min(0).default(500),
  AGENT_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  AGENT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  RETRY_BASE_DELAY_MS: z.coerce.number().int().min(0).default(300),
  RUN_DEADLINE_MS: z.coerce.number().int().positive().default(60_000),
  ALLOW_AUTOMATIC_DECISIONS: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  ENABLE_FAULT_INJECTION: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
});

const env = envSchema.parse(process.env);

export const config = {
  port: env.PORT,
  databasePath: env.DATABASE_PATH,
  mockLatencyMs: env.MOCK_LATENCY_MS,
  automaticDecisionsAllowed: env.ALLOW_AUTOMATIC_DECISIONS,
  faultInjectionEnabled: env.ENABLE_FAULT_INJECTION,
  limits: {
    agentTimeoutMs: env.AGENT_TIMEOUT_MS,
    maxAttempts: env.AGENT_MAX_ATTEMPTS,
    retryBaseDelayMs: env.RETRY_BASE_DELAY_MS,
    runDeadlineMs: env.RUN_DEADLINE_MS,
  },
};
export type Limits = typeof config.limits;
