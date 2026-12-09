import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import {
  formatIssues,
  PolicySystemSchema,
  RULE_FIELDS,
  SourceFileSchema,
  TeamPolicySchema,
  type ConfigError,
  type PolicySystem,
  type SourceFile,
  type TeamFileInfo,
  type TeamPolicy,
} from './schema.js';

/** A team file as read from disk; `file` and `policy` are absent when it cannot be used. */
export interface TeamFile {
  info: TeamFileInfo;
  file?: SourceFile;
  policy?: TeamPolicy;
}

const EXTENSION = '.json';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A team file's name is part of a file name and of every refusal it causes. */
export function isTeamFileName(name: string): boolean {
  return /^[a-z0-9][a-z0-9_-]*$/u.test(name);
}

/** The name a team file gets from where it came from: the file name, without extension. */
export function teamFileNameFor(location: string): string {
  const name = fileNameOf(location)
    .replace(/\.jsonc?$/iu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]+/gu, '-')
    .replaceAll(/^[-_]+|-+$/gu, '');
  return name || 'team';
}

/**
 * The file a path or URL names. GitLab's repository files API puts the file's
 * path, URL-encoded, in front of a closing /raw
 * (.../repository/files/config%2Fsap-systems.jsonc/raw?ref=main), which is undone first.
 */
export function fileNameOf(location: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\//iu.test(location)) return basename(location);
  const path = new URL(location).pathname.replace(/\/raw$/u, '');
  try {
    return basename(decodeURIComponent(path));
  } catch {
    return basename(path);
  }
}

export function teamFilePath(dir: string, name: string): string {
  return join(dir, `${name}${EXTENSION}`);
}

export function ruleFieldsOf(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(RULE_FIELDS.filter((field) => field in entry).map((field) => [field, entry[field]]));
}

export function withoutRuleFields(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entry).filter(([field]) => !(RULE_FIELDS as readonly string[]).includes(field)),
  );
}

/**
 * The rules of a team file: its `policy` section plus the rule fields of its
 * systems. Every system it defines is listed, with rules or without, since
 * `blockUnlistedSystems` asks which systems the file knows.
 */
export function teamPolicyOf(name: string, file: SourceFile): { policy?: TeamPolicy; error?: string } {
  const systems: Record<string, PolicySystem> = {};
  const problems: string[] = [];
  for (const [system, entry] of Object.entries(file.systems)) {
    const parsed = PolicySystemSchema.safeParse({ url: entry.url, client: entry.client, ...ruleFieldsOf(entry) });
    if (parsed.success) systems[system] = parsed.data;
    else problems.push(`systems.${system}: ${formatIssues(parsed.error)}`);
  }
  if (problems.length > 0) return { error: problems.join('; ') };
  return { policy: { ...(file.policy ?? TeamPolicySchema.parse({})), name, systems } };
}

async function readTeamFile(path: string, name: string): Promise<TeamFile> {
  const info: TeamFileInfo = { name, path, systems: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    return { info: { ...info, error: message(error) } };
  }
  const parsed = SourceFileSchema.safeParse(raw);
  if (!parsed.success) return { info: { ...info, error: formatIssues(parsed.error) } };
  const file = parsed.data;
  const read: TeamFileInfo = { ...info, source: file.source, added: file.added, systems: Object.keys(file.systems) };
  const { policy, error } = teamPolicyOf(name, file);
  if (error) return { info: { ...read, error } };
  return { info: read, file, policy };
}

/** Of two team files defining the same system, the one set up first wins; so they are kept in that order. */
function olderFirst(a: TeamFile, b: TeamFile): number {
  const added = (a.info.added ?? '￿').localeCompare(b.info.added ?? '￿');
  return added === 0 ? a.info.name.localeCompare(b.info.name) : added;
}

/**
 * Reads every team file in `dir`, oldest first. A missing directory means no
 * team files. One that exists but cannot be read is an error, which blocks
 * every system: a broken team file must not quietly lift the rules it holds.
 */
export async function readTeamFiles(dir: string): Promise<{ files: TeamFile[]; error?: string }> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { files: [] };
    return { files: [], error: message(error) };
  }
  const files = await Promise.all(
    entries
      .filter((entry) => entry.endsWith(EXTENSION))
      .map((entry) => readTeamFile(join(dir, entry), entry.slice(0, -EXTENSION.length))),
  );
  return { files: files.toSorted(olderFirst) };
}

/** URL origin and client, the identity of a system whatever it is called. */
function identity(entry: Record<string, unknown>): string | undefined {
  if (typeof entry.url !== 'string' || !URL.canParse(entry.url)) return undefined;
  return `${new URL(entry.url).origin.toLowerCase()}|${typeof entry.client === 'string' || typeof entry.client === 'number' ? entry.client.toString() : ''}`;
}

/**
 * The connection settings of all team files as one configuration layer, which
 * local settings override. A system defined twice, under the same name or
 * with the same URL and client, is taken from the older team file and the
 * duplicate reported; the rules of both still apply.
 */
export function teamSettings(
  files: TeamFile[],
  errors: ConfigError[],
): { config: Record<string, unknown>; owners: Map<string, string> } {
  const systems: Record<string, Record<string, unknown>> = {};
  const owners = new Map<string, string>();
  let defaultSystem: string | undefined;
  let importFioriSystems: boolean | undefined;
  for (const { info, file } of files) {
    if (!file) continue;
    for (const [name, entry] of Object.entries(file.systems)) {
      const key = identity(entry);
      const twin = owners.has(name)
        ? name
        : Object.keys(systems).find((other) => key !== undefined && identity(systems[other]) === key);
      if (twin) {
        const first = `team file "${owners.get(twin)}", which was set up earlier`;
        errors.push({
          scope: `system:${twin}`,
          message:
            twin === name
              ? `Team file "${info.name}" defines a system "${name}" as well; the one from ${first}, is used. The rules of both apply.`
              : `System "${name}" in team file "${info.name}" has the URL and client of "${twin}" from ${first}, so only "${twin}" is configured. The rules of both apply.`,
        });
        continue;
      }
      systems[name] = withoutRuleFields(entry);
      owners.set(name, info.name);
    }
    defaultSystem ??= file.defaultSystem;
    importFioriSystems ??= file.importFioriSystems;
  }
  const config = {
    ...(defaultSystem === undefined ? {} : { defaultSystem }),
    ...(importFioriSystems === undefined ? {} : { importFioriSystems }),
    systems,
  };
  return { config, owners };
}

/** Writes a team file and keeps the previous version as .bak; returns whether there was one. */
export async function writeTeamFile(dir: string, name: string, content: Record<string, unknown>): Promise<boolean> {
  const path = teamFilePath(dir, name);
  await mkdir(dir, { recursive: true });
  let existed = true;
  try {
    await copyFile(path, `${path}.bak`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    existed = false;
  }
  await writeFile(path, `${JSON.stringify(content, null, 2)}\n`, 'utf8');
  return existed;
}

export async function removeTeamFile(dir: string, name: string): Promise<void> {
  await rm(teamFilePath(dir, name));
}
