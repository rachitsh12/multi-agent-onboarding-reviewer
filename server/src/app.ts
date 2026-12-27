import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createCaseSchema, humanDecisionSchema, startRunSchema, type AppConfig,
} from '@reviewer/shared';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { z } from 'zod';
import { agentCards } from './agents/registry';
import type { Repository } from './db/repository';
import { sampleCases } from './db/samples';
import { ConflictError, NotFoundError } from './errors';
import type { Supervisor } from './orchestrator/supervisor';

interface Dependencies {
  repository: Repository;
  supervisor: Supervisor;
  providerName: string;
  faultInjectionEnabled: boolean;
  automaticDecisionsAllowed: boolean;
}

export function createApp({ repository, supervisor, providerName, faultInjectionEnabled, automaticDecisionsAllowed }: Dependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/config', (_req, res) => {
    res.json({ provider: providerName, faultInjectionEnabled, automaticDecisionsAllowed, agents: agentCards } satisfies AppConfig);
  });
  app.get('/api/samples', (_req, res) => { res.json(sampleCases()); });
  app.get('/api/metrics', (_req, res) => { res.json(repository.getMetrics()); });

  app.get('/api/cases', (_req, res) => { res.json(repository.listCases()); });
  app.post('/api/cases', (req, res) => {
    const body = createCaseSchema.parse(req.body);
    res.status(201).json(repository.getCase(repository.createCase(body.title, body.data)));
  });
  app.get('/api/cases/:id', (req, res) => { res.json(repository.getCase(req.params.id)); });

  app.post('/api/cases/:id/runs', (req, res) => {
    const body = startRunSchema.parse(req.body);
    if (body.fault && !faultInjectionEnabled) throw new ConflictError('Fault injection is disabled');
    const { runId } = supervisor.start(req.params.id, body);
    res.status(202).json(repository.getRun(runId));
  });
  app.get('/api/runs/:id', (req, res) => { res.json(repository.getRun(req.params.id)); });
  app.post('/api/runs/:id/decision', (req, res) => {
    supervisor.decide(req.params.id, humanDecisionSchema.parse(req.body));
    res.json(repository.getRun(req.params.id));
  });
  app.use('/api', () => { throw new NotFoundError('Unknown API route'); });

  const clientBuild = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (existsSync(clientBuild)) app.use(express.static(clientBuild));

  const onError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    } else if (error instanceof NotFoundError) {
      res.status(404).json({ error: error.message });
    } else if (error instanceof ConflictError) {
      res.status(409).json({ error: error.message });
    } else if (error instanceof Error && 'status' in error && typeof error.status === 'number' && error.status < 500) {
      res.status(error.status).json({ error: 'The request body could not be read' });
    } else {
      console.error(error);
      res.status(500).json({ error: 'Unexpected server error' });
    }
  };
  app.use(onError);
  return app;
}
