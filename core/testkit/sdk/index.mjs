// Local stand-in for Telegram Serverless' `sdk` (docs/tgcloud-sdk.md in every bot). Copied into each core bot as test/core/sdk/.
export { db } from './db.mjs';
export { api, BotApiError, InputFile } from './api.mjs';
export { fetch } from './fetch.mjs';
export { cache, kv } from './cache.mjs';
export { tasks, TaskError } from './tasks.mjs';

export class EndpointError extends Error {
  constructor(description, parameters) {
    super(description);
    this.parameters = parameters;
  }
}
