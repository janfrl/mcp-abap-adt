import { homedir } from 'node:os';
import { join } from 'node:path';

/** The same resolution rc9 uses for the rc file, so everything of this server lives side by side. */
export function userConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.XDG_CONFIG_HOME || homedir();
}

/** Directory for the files this server keeps besides the rc file. */
export const APP_DIR = '.mcp-abap-adt';

/** Where `setup --from` keeps the team files, one per source. */
export function defaultSourcesDir(configDir: string): string {
  return join(configDir, APP_DIR, 'sources');
}

export function defaultAuditDir(configDir: string): string {
  return join(configDir, APP_DIR, 'audit');
}
