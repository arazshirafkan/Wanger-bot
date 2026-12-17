// (Copied from wanger-music tests/sdk/fetch.mjs, 2026-11-12; Phase 7 adds setFetch.)
// The SDK's fetch: tests have no network. A test may install a fake with setFetch(fn) (null = off).
let handler = null;
export const setFetch = (fn) => {
  handler = fn;
};
export const fetch = async (url, init) => {
  if (handler) return handler(String(url), init || {});
  throw new Error(`fetch(${url}) is not available in tests`);
};
