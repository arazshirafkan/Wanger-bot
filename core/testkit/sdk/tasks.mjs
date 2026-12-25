// `tasks.enqueue`: keeps what the bot queued; the harness runs it (h.runTasks). Like the platform it refuses a
// task that has no module, an input that isn't a JSON object, and a delay over 24 hours.
export class TaskError extends Error {
  constructor(type, description) {
    super(description);
    this.type = type;
    this.description = description;
  }
}

export const queue = [];
export const known = new Set(); // names of tgcloud/tasks/*.js, filled by the harness

export const tasks = {
  async enqueue(name, input = {}, { delay = 0, at } = {}) {
    if (!known.has(name)) throw new TaskError('NOT_FOUND', `no task ${name}`);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TaskError('INVALID_REQUEST', 'input must be an object');
    const now = Math.floor(Date.now() / 1000);
    const runAt = at === undefined ? now + delay : Number(at);
    if (runAt - now > 86400) throw new TaskError('INVALID_REQUEST', 'at most 24 hours ahead');
    queue.push({ name, input: JSON.parse(JSON.stringify(input)), runAt, enqueuedAt: now });
  },
};
