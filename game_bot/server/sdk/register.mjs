// `node --import ./server/sdk/register.mjs …` makes `import … from 'sdk'` resolve to this folder.
import { register } from 'node:module';

register('./hooks.mjs', import.meta.url);
