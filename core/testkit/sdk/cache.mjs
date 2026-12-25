// `cache` and `kv`: in memory, with ttl on the test's clock (Date.now) and the platform's key rule.
function store() {
  const map = new Map();
  const alive = (key) => {
    if (!/^[A-Za-z0-9_\-.:/]{1,128}$/.test(key)) throw new Error(`INVALID_REQUEST: ${key}`);
    const e = map.get(key);
    if (e && e.until && e.until <= Date.now()) map.delete(key);
    return map.get(key);
  };
  const put = (key, value, ttl) => map.set(key, { value: JSON.stringify(value), until: ttl ? Date.now() + ttl * 1000 : 0 });
  return {
    get: async (key) => (alive(key) ? JSON.parse(alive(key).value) : null),
    set: async (key, value, { ttl } = {}) => {
      alive(key);
      put(key, value, ttl);
    },
    add: async (key, value, { ttl } = {}) => {
      if (alive(key)) return false;
      put(key, value, ttl);
      return true;
    },
    delete: async (key) => !!alive(key) && map.delete(key),
    incr: async (key, delta = 1, { ttl } = {}) => {
      const e = alive(key);
      const value = (e ? JSON.parse(e.value) : 0) + delta;
      if (e) e.value = JSON.stringify(value);
      else put(key, value, ttl);
      return value;
    },
  };
}
export const cache = store();
export const kv = store();
