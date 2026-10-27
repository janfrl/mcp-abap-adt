import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { AuditSettings } from '../config/schema.js';
import { logWarn } from '../lib/log.js';

export interface AuditEntry {
  tool: string;
  system?: string;
  decision: 'allowed' | 'refused';
  reason?: string;
  /** What the call is about: object names, a table, a variant. Never a result, source code or query text. */
  subject: Record<string, unknown>;
}

/** Arguments that can carry anything at all, which a log of what was accessed has no business keeping. */
const UNLOGGED = new Set(['source']);
const MAX_VALUE_LENGTH = 200;

/**
 * The arguments worth logging. ExecuteQuery's text is replaced by the tables it
 * reads: its literals can hold personal data, and the tables are the point.
 */
export function auditSubject(
  tool: string,
  args: Record<string, unknown>,
  tables?: string[] | { error: string },
): Record<string, unknown> {
  const subject: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (UNLOGGED.has(key) || (tool === 'ExecuteQuery' && key === 'query')) continue;
    if (typeof value === 'string') subject[key] = value.slice(0, MAX_VALUE_LENGTH);
    else if (typeof value === 'number' || typeof value === 'boolean') subject[key] = value;
  }
  if (tables) subject.tables = Array.isArray(tables) ? tables : `(not recognised: ${tables.error})`;
  return subject;
}

/**
 * A local, append-only record of every tool call: one JSON line per call in a
 * file per month. It is written before the call runs, so a call that cannot be
 * recorded can still be stopped, which is what a policy requiring the log asks for.
 */
export class AuditLog {
  #ready?: Promise<unknown>;

  constructor(
    readonly settings: AuditSettings,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Throws when the entry cannot be written and the log is required. */
  async record(entry: AuditEntry): Promise<void> {
    if (!this.settings.enabled) return;
    const time = this.now().toISOString();
    const file = join(this.settings.dir, `${time.slice(0, 7)}.jsonl`);
    try {
      this.#ready ??= mkdir(this.settings.dir, { recursive: true });
      await this.#ready;
      await appendFile(file, `${JSON.stringify({ time, ...entry })}\n`, 'utf8');
    } catch (error) {
      this.#ready = undefined;
      const problem = `the audit log could not be written to ${file}: ${error instanceof Error ? error.message : String(error)}`;
      if (this.settings.required) {
        throw new Error(`Refused, because a team file requires an audit log and ${problem}`, { cause: error });
      }
      logWarn(problem);
    }
  }
}
