// The core's SDK emulator (test/core/sdk/) plus `sdk/tasks`, which it doesn't have yet.
import './core/sdk/register.mjs';
import { register } from 'node:module';

register('./tasks-hooks.mjs', import.meta.url);
