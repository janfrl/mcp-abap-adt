import { loadAppConfig } from '../config/load.js';
import { defaultRcDir } from './rcFile.js';
import { atcParts, auditLogValue, dataRuleParts, labelled, teamFilesValue, teamMark } from './rulesSummary.js';
import type { SetupDeps } from './setup.js';
import { defaultIo } from './storeCredentials.js';
import { renderTable } from './table.js';

export interface PolicyOptions {
  configFile?: string;
  sourcesDir?: string;
}

/**
 * Shows the rules in effect per system and where they come from. There is
 * deliberately no command to edit a rule: a team file changes where the team
 * maintains it, local rules with `config`.
 */
export async function policy(options: PolicyOptions = {}, deps: SetupDeps = {}): Promise<number> {
  const io = deps.io ?? defaultIo;
  const rcDir = deps.rcDir ?? defaultRcDir();
  const config = await loadAppConfig({
    configFile: options.configFile,
    sourcesDir: options.sourcesDir,
    ...(deps.rcDir ? { homeDir: rcDir, cwd: rcDir, configDir: rcDir, env: deps.env ?? {} } : {}),
  });

  const teamFiles = config.teamFiles?.files ?? [];
  const lines: string[] = [
    ...labelled('Team files', 14, teamFilesValue(config)),
    ...labelled('Audit log', 14, [auditLogValue(config)]),
    '',
  ];

  const rows = [...config.systems].map(([name, system]) => {
    const rules = system.rules;
    const tools = Object.entries(rules?.disabledTools ?? {});
    const tables = rules ? dataRuleParts(rules) : [];
    return [
      name,
      rules?.role ?? '',
      rules?.blocked ? `BLOCKED: ${rules.blocked}` : 'open',
      tools.map(([tool, source]) => `${tool}${teamMark(source)}`).join(', '),
      tables.join('; '),
      rules ? atcParts(rules).join(' ') : '',
    ];
  });
  lines.push(
    rows.length > 0
      ? renderTable(['system', 'role', 'status', 'tools off', 'tables', 'atc variants'], rows)
      : 'No systems.',
  );
  if (config.errors.length > 0) {
    lines.push('', 'Problems:', ...config.errors.map((error) => `  [${error.scope}] ${error.message}`));
  }
  if (teamFiles.length > 0) {
    lines.push('', '(name) marks a restriction from that team file, which local settings cannot lift.');
  }
  io.out(`${lines.join('\n')}\n`);
  return teamFiles.some((file) => file.error) ? 1 : 0;
}
