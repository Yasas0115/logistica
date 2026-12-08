export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

// Per tab, so two tabs never share a single-use refresh token.
const make = (s: () => Storage): KV => ({
  get: async (k) => s().getItem(k),
  set: async (k, v) => s().setItem(k, v),
  remove: async (k) => s().removeItem(k),
});

export const secureKV = make(() => sessionStorage);
export const plainKV = make(() => localStorage);
