import { readFile } from 'node:fs/promises';

import { readTeamFiles, removeTeamFile, writeTeamFile, type TeamFile } from '../config/teamFiles.js';
import {
  buildTeamFile,
  describeTeamRules,
  fetchTeamObject,
  sourcesDirFor,
  teamFileWarnings,
  type SetupDeps,
} from './setup.js';
import { defaultIo, type CliIo } from './storeCredentials.js';
import { renderTable } from './table.js';

export interface SourcesOptions {
  /** Nothing to list the team files, `refresh` or `remove`. */
  action?: string;
  name?: string;
  sourcesDir?: string;
}

const USAGE = 'Usage: mcp-abap-adt sources [refresh [<name>] | remove <name>]\n';

/**
 * Lists the team files, fetches them again from where they came from, or
 * removes one. There is deliberately no command to edit one: a team file
 * changes where the team maintains it, local settings with `config`.
 */
export async function sources(options: SourcesOptions = {}, deps: SetupDeps = {}): Promise<number> {
  const io = deps.io ?? defaultIo;
  const dir = options.sourcesDir ?? sourcesDirFor(deps);
  if (!options.action) return list(dir, io);
  if (options.action === 'refresh') return refresh(dir, options.name, deps, io);
  if (options.action === 'remove') return remove(dir, options.name, io);
  io.err(`Unknown sources action "${options.action}".\n${USAGE}`);
  return 2;
}

async function list(dir: string, io: CliIo): Promise<number> {
  const { files, error } = await readTeamFiles(dir);
  if (error) {
    io.err(`The team files in ${dir} cannot be read, so every system is blocked: ${error}\n`);
    return 1;
  }
  if (files.length === 0) {
    io.out(`No team files in ${dir}. Add one with: mcp-abap-adt setup --from <path or https URL>\n`);
    return 0;
  }
  const rows = files.map(({ info, file }) => [
    info.name,
    info.source ?? '(not recorded)',
    info.added?.slice(0, 10) ?? '',
    info.systems.join(', '),
    info.error ? `UNUSABLE, every system is blocked: ${info.error}` : file ? describeTeamRules(file) : '',
  ]);
  io.out(
    `Team files in ${dir}, oldest first; of two defining the same system, the older one wins:\n\n` +
      `${renderTable(['name', 'source', 'added', 'systems', 'rules'], rows)}\n\n` +
      'Fetch them again with mcp-abap-adt sources refresh; the rules in effect per system: mcp-abap-adt policy\n',
  );
  return files.some((file) => file.info.error) ? 1 : 0;
}

/** A file that cannot be used may still name where it came from; that is exactly when a refresh is wanted. */
async function locationOf(file: TeamFile): Promise<string | undefined> {
  if (file.info.source) return file.info.source;
  try {
    const source = (JSON.parse(await readFile(file.info.path, 'utf8')) as { source?: unknown }).source;
    return typeof source === 'string' ? source : undefined;
  } catch {
    return undefined;
  }
}

async function refresh(dir: string, name: string | undefined, deps: SetupDeps, io: CliIo): Promise<number> {
  const { files, error } = await readTeamFiles(dir);
  if (error) {
    io.err(`The team files in ${dir} cannot be read: ${error}\n`);
    return 2;
  }
  const targets = name ? files.filter((file) => file.info.name === name) : files;
  if (targets.length === 0) {
    io.err(
      name
        ? `There is no team file "${name}". Team files: ${files.map((file) => file.info.name).join(', ') || '(none)'}.\n`
        : `There are no team files in ${dir}. Add one with: mcp-abap-adt setup --from <path or https URL>\n`,
    );
    return 2;
  }

  // Fetched side by side, each reporting into its own buffer, so the report still reads file by file.
  const results = await Promise.all(targets.map((file) => refreshOne(dir, file, deps, io)));
  const refreshed = results.filter((result) => result.ok).map((result) => result.name);
  // Clashes are judged once every file is written, against the new versions of all of them.
  const warnings = await Promise.all(refreshed.map((teamName) => teamFileWarnings(teamName, dir, deps)));
  for (const result of results) {
    for (const text of result.err) io.err(text);
    for (const text of result.out) io.out(text);
    for (const warning of warnings[refreshed.indexOf(result.name)] ?? []) io.out(`  warning:  ${warning}\n`);
  }
  if (refreshed.length > 0) io.out('Restart your MCP clients to pick up the changes.\n');
  if (refreshed.length === targets.length) return 0;
  return refreshed.length === 0 ? 2 : 1;
}

async function refreshOne(dir: string, file: TeamFile, deps: SetupDeps, io: CliIo) {
  const { name, systems: before } = file.info;
  const result = { name, ok: false, out: [] as string[], err: [] as string[] };
  const buffered: CliIo = {
    ...io,
    out: (text) => void result.out.push(text),
    err: (text) => void result.err.push(text),
  };

  const location = await locationOf(file);
  if (!location) {
    buffered.err(
      `Team file "${name}" does not say where it came from, so there is nothing to fetch; set it up again with mcp-abap-adt setup --from <path or https URL>.\n`,
    );
    return result;
  }
  const raw = await fetchTeamObject(location, deps, buffered);
  if (typeof raw === 'number') {
    buffered.err(`Team file "${name}" was left as it is.\n`);
    return result;
  }
  const built = buildTeamFile(raw, location, file.info.added ?? new Date().toISOString());
  if ('error' in built) {
    buffered.err(`${location} is invalid - ${built.error}\nTeam file "${name}" was left as it is.\n`);
    return result;
  }
  await writeTeamFile(dir, name, built.content);

  const after = built.systems.map(([system]) => system);
  const added = built.systems.filter(([system, config]) => !before.includes(system) && config.keychain);
  const gone = before.filter((system) => !after.includes(system));
  buffered.out(`Updated team file "${name}" from ${location} (previous version kept as .bak).\n`);
  buffered.out(`  systems:  ${after.join(', ')}\n`);
  if (gone.length > 0) buffered.out(`  removed:  ${gone.join(', ')}\n`);
  const rules = describeTeamRules(built.content);
  if (rules) buffered.out(`  rules:    ${rules}\n`);
  if (added.length > 0) {
    const names = added.map(([system]) => system).join(',');
    buffered.out(`  new:      ${names}; store the password with: mcp-abap-adt store-credentials --systems ${names}\n`);
  }
  result.ok = true;
  return result;
}

async function remove(dir: string, name: string | undefined, io: CliIo): Promise<number> {
  if (!name) {
    io.err(USAGE);
    return 2;
  }
  const { files } = await readTeamFiles(dir);
  const file = files.find((candidate) => candidate.info.name === name);
  if (!file) {
    io.err(
      `There is no team file "${name}". Team files: ${files.map((other) => other.info.name).join(', ') || '(none)'}.\n`,
    );
    return 2;
  }
  await removeTeamFile(dir, name);
  io.out(
    `Removed team file "${name}" (${file.info.path}): its systems${file.info.systems.length > 0 ? ` (${file.info.systems.join(', ')})` : ''} and its rules no longer apply.\n` +
      'Their keychain entries stay, since the SAP Fiori tools extension may share them. Restart your MCP clients to pick it up.\n',
  );
  return 0;
}
