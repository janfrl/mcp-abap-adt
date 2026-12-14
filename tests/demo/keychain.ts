import type { KeychainBackend } from '../../src/auth/types.js';

/** The user every demo system knows. */
export const DEMO_USER = 'DEVELOPER';
/** Invented, and never shown: the examples only prove that it travels from the keychain to the system. */
export const DEMO_PASSWORD = 'demo-password';

/** Stands in for the OS keychain: what `setup` stores here, the server and the commands read back. */
export function memoryKeychain(): KeychainBackend {
  const entries = new Map<string, string>();
  return {
    getPassword: async (service, account) => entries.get(`${service} ${account}`) ?? null,
    setPassword: async (service, account, secret) => void entries.set(`${service} ${account}`, secret),
  };
}
