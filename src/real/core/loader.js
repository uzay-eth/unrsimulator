// Jobs are selected again after each download so moving players change the order.
export function createLoader(ctx, setBusy) {
  const queue = [];
  const waiters = [];
  let started = false;
  let running = false;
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
        try { job.resolve(await job.load(ctx.quality)); }
        catch (error) { job.reject(error); }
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
  };
}
