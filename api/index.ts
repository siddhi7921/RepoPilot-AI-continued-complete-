import fs from 'node:fs';
import { ZodError } from 'zod';
import OpenAI from 'openai';
import { verify, runnerConfigured } from '../server/verification.js';
import { ApiError, investigate, model, patchedSources, publicReport, requestSchema, type Job } from '../server/investigation.js';

const TMP_JOBS_FILE = '/tmp/repopilot-jobs.json';

function readJobs(): Job[] {
  try {
    if (fs.existsSync(TMP_JOBS_FILE)) {
      return JSON.parse(fs.readFileSync(TMP_JOBS_FILE, 'utf8'));
    }
  } catch {
    // Ignore corrupt temp store
  }
  return [];
}

function writeJobs(jobs: Job[]) {
  try {
    fs.writeFileSync(TMP_JOBS_FILE, JSON.stringify(jobs.slice(0, 50)));
  } catch {
    // Ephemeral fallback
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/$/, '');
    const method = req.method || 'GET';

    if (!['GET', 'POST'].includes(method)) {
      return res.status(405).json({ detail: 'Method not allowed.' });
    }

    if (pathname === '/api/health' && method === 'GET') {
      return res.status(200).json({
        status: 'ok',
        database: 'ephemeral-tmp',
        provider: process.env.OPENAI_API_KEY ? 'openai' : 'evidence-retrieval-mode',
        verification_worker: runnerConfigured() ? 'configured_not_probed' : 'unconfigured',
        github: 'token_optional',
        ai: process.env.OPENAI_API_KEY ? 'configured' : 'retrieval_only',
      });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      return res.status(200).json({ authenticated: true, username: 'demo@repopilot.local', auth_mode: 'demo' });
    }

    if (pathname === '/api/diagnostics/provider' && method === 'POST') {
      if (!process.env.OPENAI_API_KEY) {
        return res.status(503).json({ detail: 'OPENAI_API_KEY is not configured. Evidence retrieval runs without an LLM key.' });
      }
      await new OpenAI().chat.completions.create(
        { model, messages: [{ role: 'user', content: 'Reply OK.' }], max_completion_tokens: 16 },
        { timeout: 12000, maxRetries: 0 }
      );
      return res.status(200).json({ provider: 'OpenAI', model, status: 'connected' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const jobs = readJobs();

    if ((pathname === '/api/jobs' || pathname === '/api/repositories/analyze') && method === 'POST') {
      const input = requestSchema.parse(body);
      const job = await investigate(input);
      jobs.unshift(job);
      writeJobs(jobs);
      return res.status(201).json(publicReport(job));
    }

    if (pathname === '/api/jobs' && method === 'GET') {
      return res.status(200).json({ jobs: jobs.map(publicReport) });
    }

    if (pathname === '/api/metrics' && method === 'GET') {
      return res.status(200).json({ jobs: jobs.length });
    }

    const match = /^\/api\/jobs\/([A-Za-z0-9_-]{1,100})(?:\/(verify|approve-patch))?$/.exec(pathname);
    if (!match) {
      throw new ApiError(404, 'API endpoint not found.');
    }

    const idx = jobs.findIndex((item) => item.job_id === match[1]);
    if (idx < 0) {
      throw new ApiError(404, 'Investigation not found.');
    }
    const job = jobs[idx];

    if (!match[2] && method === 'GET') {
      return res.status(200).json(publicReport(job));
    }
    if (!match[2] || method !== 'POST') {
      throw new ApiError(405, 'Method not allowed.');
    }

    if (match[2] === 'approve-patch') {
      if (body?.approved !== true) throw new ApiError(400, 'Explicit patch approval is required.');
      if (job.patch_approved) throw new ApiError(409, 'This patch has already been approved.');
      job.approved_source_files = patchedSources(job.patch, job.source_files, job.evidence.map((item) => item.path));
      job.approved_files = Object.entries(job.approved_source_files)
        .filter(([p, content]) => content !== job.source_files[p])
        .map(([p, content]) => ({ path: p, content }));
      job.patch_approved = true;
      job.verification = {
        status: 'NOT_RUN',
        command: null,
        tested_commit: job.revision,
        exit_code: null,
        logs: '',
        details: 'Approved snapshot changed. Run verification again.',
      };
      job.events.push({
        stage: 'patch_approval',
        status: 'complete',
        at: new Date().toISOString(),
        detail: 'Approved patch applied to a disposable source snapshot.',
      });
    } else {
      job.verification = await verify(job);
      job.events.push({
        stage: 'verification',
        status: job.verification.status,
        at: new Date().toISOString(),
        detail: job.verification.details,
      });
    }

    job.updated_at = new Date().toISOString();
    job.steps = job.events;
    jobs[idx] = job;
    writeJobs(jobs);
    return res.status(200).json(publicReport(job));
  } catch (error) {
    if (error instanceof ApiError) return res.status(error.status).json({ detail: error.message });
    if (error instanceof ZodError) {
      return res.status(422).json({ detail: error.issues.map((issue) => ({ msg: `${issue.path.join('.')}: ${issue.message}` })) });
    }
    return res.status(503).json({ detail: 'The service could not complete the request. Please retry shortly.' });
  }
}
