// Worker thread: runs jobs sent by run.ts.
import { parentPort } from 'node:worker_threads';
import { runJob } from './jobs.ts';
import type { Job } from './jobs.ts';

parentPort!.on('message', (job: Job) => {
  try { parentPort!.postMessage({ ok: true, out: runJob(job) }); }
  catch (e) { parentPort!.postMessage({ ok: false, error: String((e as Error).stack ?? e) }); }
});
