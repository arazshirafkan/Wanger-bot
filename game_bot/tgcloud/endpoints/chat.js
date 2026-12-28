/* { room, text | phrase, after }: writes in the room's chat; gives the messages after `after`. See lib/chat.js. */
import { endpoint } from '../lib/endpoint.js';
import { postMessage } from '../lib/chat.js';

export default endpoint(postMessage);
