/* Talks to the sketch Web Worker. A newer request of the same kind supersedes the pending
 * one, so a slow old result can never be drawn over a newer one. */

export class SupersededError extends Error {
  constructor() {
    super("Superseded by a newer request");
    this.name = "SupersededError";
  }
}

export const defaultWorkerFactory = () =>
  new Worker(new URL("./sketch-worker.js", import.meta.url), { type: "module" });

export function createSketchClient(workerFactory = defaultWorkerFactory) {
  let worker = null;
  let nextJob = 1;
  const pending = new Map(); // jobId -> { resolve, reject, kind }
  const latest = new Map(); // kind -> jobId

  function ensureWorker() {
    if (worker) return worker;
    worker = workerFactory();
    worker.onmessage = (event) => {
      const { jobId, error } = event.data || {};
      const job = pending.get(jobId);
      if (!job) return; // superseded: ignore the late answer
      pending.delete(jobId);
      if (latest.get(job.kind) === jobId) latest.delete(job.kind);
      if (error) job.reject(new Error(error));
      else job.resolve(job.kind === "steps" ? event.data.stages : event.data.gray);
    };
    worker.onerror = (event) => {
      const err = new Error((event && event.message) || "Sketch worker failed");
      pending.forEach((job) => job.reject(err));
      pending.clear();
      latest.clear();
      worker = null; // a fresh worker is made on the next request
    };
    return worker;
  }

  function request(kind, payload) {
    const target = ensureWorker();
    const previous = latest.get(kind);
    if (previous && pending.has(previous)) {
      pending.get(previous).reject(new SupersededError());
      pending.delete(previous);
    }
    const jobId = nextJob++;
    latest.set(kind, jobId);
    return new Promise((resolve, reject) => {
      pending.set(jobId, { resolve, reject, kind });
      target.postMessage({ jobId, kind, ...payload });
    });
  }

  return {
    sketch: (rgba, config) => request("sketch", { rgba, config }),
    steps: (rgba) => request("steps", { rgba }),
  };
}
