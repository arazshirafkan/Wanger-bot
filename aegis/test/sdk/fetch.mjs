/* Outbound HTTP like the platform's. Tests put a stand-in in front of the network with stubFetch(fn)
 * (and remove it with stubFetch(null)). Without one, a call fails like an unreachable host: the suites
 * never reach outside services (a random reversed tarot card, say, must not download its picture). */
let impl = null;
export const fetch = (...args) => (impl ? impl(...args) : Promise.reject(new TypeError('fetch failed: no network in the local tests')));
export const stubFetch = (fn) => {
  impl = fn || null;
};
