export function installChromeLocal(initialData = {}) {
  const data = structuredClone(initialData);
  const local = {
    async get(keys) {
      if (keys === undefined || keys === null) return structuredClone(data);
      if (typeof keys === 'string') {
        return Object.hasOwn(data, keys) ? { [keys]: structuredClone(data[keys]) } : {};
      }
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.filter((key) => Object.hasOwn(data, key))
          .map((key) => [key, structuredClone(data[key])]));
      }
      if (typeof keys === 'object') {
        return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [
          key,
          Object.hasOwn(data, key) ? structuredClone(data[key]) : structuredClone(fallback),
        ]));
      }
      throw new TypeError('Mock storage.local.get received unsupported keys');
    },
    async set(values) {
      Object.assign(data, structuredClone(values));
    },
    async clear() {
      for (const key of Object.keys(data)) delete data[key];
    },
  };

  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { storage: { local } },
  });

  return {
    local,
    snapshot: () => structuredClone(data),
    restore() {
      if (previous) Object.defineProperty(globalThis, 'chrome', previous);
      else delete globalThis.chrome;
    },
  };
}
