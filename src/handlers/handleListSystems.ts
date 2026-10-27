import type { ConnectionRegistry } from '../connection/registry.js';
import { return_text, type ToolResult } from '../lib/result.js';

/**
 * Reports the configured systems, the restrictions on them and any configuration problems. Deliberately
 * does no network or keychain I/O, and never exposes usernames or passwords.
 */
export function handleListSystems(registry: ConnectionRegistry): ToolResult {
  return return_text(
    JSON.stringify(
      {
        defaultSystem: registry.defaultSystem ?? null,
        systems: registry.listSystems(),
        // Present only when there are any, so a reader can tell "no team file" from "a lenient one".
        ...(registry.teamFiles.length > 0
          ? {
              teamFiles: registry.teamFiles.map(({ name, source, error }) => ({ name, source, error })),
            }
          : {}),
        ...(registry.audit?.enabled
          ? { auditLog: { dir: registry.audit.dir, required: registry.audit.required } }
          : {}),
        configErrors: registry.configErrors,
      },
      null,
      2,
    ),
  );
}
