// Jobs are selected again after each download so moving players change the order.
// Every job is bounded by a per-job safety timeout (opts.jobTimeoutMs, default 20000 ms) so a stalled asset
// can never keep the queue (and the "Loading campus details…" chip) busy forever; the timer is cleared when
// the job settles, so no open timers linger in Node tests.
export function createLoader(ctx, setBusy, opts = {}) {
  const queue = [];
  const waiters = [];
  let started = false;
  let running = false;
  const jobTimeoutMs = Number.isFinite(opts.jobTimeoutMs) && opts.jobTimeoutMs > 0 ? opts.jobTimeoutMs : 20000;

  async function runJob(job) {
    let timer = 0;
    try {
      const loaded = job.load(ctx.quality);
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`loader: asset job timed out after ${jobTimeoutMs} ms`)), jobTimeoutMs);
        if (typeof timer.unref === 'function') timer.unref(); // Node: never hold the event loop open
      });
      job.resolve(await Promise.race([loaded, timeout]));
    } catch (error) {
      job.reject(error);
    } finally {
      clearTimeout(timer);
    }
  }

  async function drain() {
    if (!started || running || !queue.length) return;
    running = true;
    setBusy(true);
    try {
      while (queue.length) {
        const player = ctx.getPlayer();
        const distance = task => task.x == null ? -1 : (task.x-player.x)**2 + (task.z-player.z)**2;
        let nearest = 0;
        for (let i = 1; i < queue.length; i++) {
          if (distance(queue[i]) < distance(queue[nearest])) nearest = i;
        }
        const [job] = queue.splice(nearest, 1);
        await runJob(job);
      }
    } finally {
      running = false;
      setBusy(false);
      for (const resolve of waiters.splice(0)) resolve();
    }
  }
  return {
    enqueue({x, z, load}) {
      return new Promise((resolve, reject) => {
        queue.push({x, z, load, resolve, reject});
        // Let all jobs discovered in this scene update participate in the choice.
        if (started && !running && queue.length === 1) queueMicrotask(drain);
      });
    },
    start() { started = true; void drain(); },
    idle() { return queue.length || running ? new Promise(resolve => waiters.push(resolve)) : Promise.resolve(); },
    isBusy() { return running || queue.length > 0; },
  };
}
