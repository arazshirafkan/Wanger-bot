// Local stand-in for `sdk/tasks` (docs/tgcloud-sdk.md, "Tasks"): a queue the test runs by hand.
export class TaskError extends Error {
  constructor(type, description) {
    super(description);
    this.type = type;
    this.description = description;
  }
}

export const queue = []; // { name, input, at (unix seconds) }
export const broken = { on: false }; // true = the platform refuses every task

export const tasks = {
  async enqueue(name, input = {}, { delay = 0, at } = {}) {
    if (broken.on) throw new TaskError('TASK_NOT_FOUND', `no task ${name}`);
    const now = Math.floor(Date.now() / 1000);
    const when = at === undefined ? now + delay : Number(at);
    if (!Number.isInteger(when) || when > now + 86400) throw new TaskError('BAD_TIME', 'at most 24 hours ahead, whole seconds');
    queue.push({ name, input: JSON.parse(JSON.stringify(input)), at: when });
  },
};
