// The replay worker, bundled from replay.worker.ts. Kept alone in this file because tests (CommonJS) can't read
// import.meta: they mock it.
export const createReplayWorker = () => new Worker(new URL('./replay.worker.ts', import.meta.url));
