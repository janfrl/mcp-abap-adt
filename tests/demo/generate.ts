import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { vi } from 'vitest';

import { config as configCommand } from '../../src/cli/config.js';
import { doctor } from '../../src/cli/doctor.js';
import { explain } from '../../src/cli/explain.js';
import { policy } from '../../src/cli/policy.js';
import { setup } from '../../src/cli/setup.js';
import { sources } from '../../src/cli/sources.js';
import type { CliIo } from '../../src/cli/storeCredentials.js';
import { loadAppConfig } from '../../src/config/load.js';
import { ConnectionRegistry } from '../../src/connection/registry.js';
import { COMMANDS as CLI_COMMANDS } from '../../src/index.js';
import { setLogSink } from '../../src/lib/log.js';
import { AuditLog } from '../../src/policy/audit.js';
import { createServer } from '../../src/server.js';
import { createDemoLandscape, teamFileText, type DemoLandscape } from './demoSystem.js';
import { DEMO_PASSWORD, DEMO_USER, memoryKeychain } from './keychain.js';
import { COMMANDS, SETUP, TOOLS, type CliExample, type ToolCall, type ToolExample } from './scenarios.js';

/**
 * Produces the examples the documentation shows, by running the code of this repository against the demo landscape.
 * The commands run as a terminal runs them and the tools as an MCP client calls them, with the rules, the configuration loader and the audit log that ship.
 * Only what a machine and a network would supply is stood in for: the SAP systems, the OS keychain, the terminal, the home directory and the clock.
 *
 * The result is one Markdown file per example, which tests/unit/examples.test.ts compares with docs/examples.
 * So a change in what the server answers, or in what a command prints, shows up as a diff of those files.
 * The pages of the site take the code blocks of a file as they are, see docs/nuxt.config.ts.
 * What the components of the landing page show comes from the summary, docs/app/data/examples.json.
 */

/** One tool call as the landing page shows it. */
export interface CallSummary {
  tool: string;
  system?: string;
  /** What the call is about: the tables of a read, or else the object it names. */
  subject?: string;
  /** Missing for a call that is in no log: it named no system, or one the configuration does not know. */
  decision?: 'allowed' | 'refused';
}

export interface Examples {
  /** The Markdown files of docs/examples, by file name. */
  files: Map<string, string>;
  /** The content of docs/app/data/examples.json. */
  summary: {
    /** The calls of every tool example, by its name. */
    calls: Record<string, CallSummary[]>;
    /** The audit log all of them left, without the reasons. */
    audit: Array<{ time: string; tool: string; system?: string; decision: string }>;
  };
}

/**
 * When the examples happen.
 * A fixed time keeps the files the same on every run.
 */
const START = new Date('2026-10-05T09:12:00.000Z');

interface Example {
  name: string;
  /** Front matter: what the site needs to know without reading the output. */
  meta: Record<string, unknown>;
  blocks: Array<{ language: string; label?: string; text: string }>;
}

function scalar(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * Front matter as YAML.
 * Every scalar is written the JSON way, which YAML reads as it is.
 */
function yaml(value: unknown, indent = ''): string {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item !== null && typeof item === 'object'
          ? `${indent}- ${yaml(item, `${indent}  `).trimStart()}`
          : `${indent}- ${scalar(item)}\n`,
      )
      .join('');
  }
  return Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .map(([key, item]) =>
      item !== null && typeof item === 'object'
        ? `${indent}${key}:\n${yaml(item, `${indent}  `)}`
        : `${indent}${key}: ${scalar(item)}\n`,
    )
    .join('');
}

/** A fence longer than any run of backticks in the text, so the text cannot end its own block. */
function fenced(language: string, label: string | undefined, text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/gu)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}${label ? ` [${label}]` : ''}\n${text.trimEnd()}\n${fence}\n`;
}

function render(example: Example): string {
  const blocks = example.blocks.map((block) => fenced(block.language, block.label, block.text));
  return `---\n${yaml(example.meta)}---\n\n${blocks.join('\n')}`;
}

/** An answer that is JSON is shown as JSON, like the one of ListSystems; every other answer is text. */
function answerLanguage(text: string): string {
  // An object or a list: a bare number or word is valid JSON too, and is text all the same.
  if (!/^\s*[{[]/u.test(text)) return 'text';
  try {
    JSON.parse(text);
    return 'json';
  } catch {
    return 'text';
  }
}

/**
 * The language of terminal output.
 * The highlighter of the site reads the escape codes in it, so colours a command prints are shown as colours.
 * The site keeps the lines of such a block whole, since a table that wraps cannot be read.
 */
const TERMINAL = 'ansi';

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Writes the home directory as `~` and its paths with forward slashes, whatever the machine calls them.
 * A path inside JSON has its backslashes doubled, so that spelling is covered too.
 */
function tidyPaths(text: string, home: string): string {
  const spellings = [home.replaceAll('\\', '\\\\'), home.replaceAll('\\', '/'), home];
  const pattern = new RegExp(
    `(?:${[...new Set(spellings)].map(escapeRegExp).join('|')})((?:[\\\\/]+[\\w.@-]+)*)`,
    'gu',
  );
  return text.replace(pattern, (_match, rest: string) => `~${rest.replaceAll(/[\\/]+/gu, '/')}`);
}

/** The terminal: what the commands print, with the questions they ask and the answers typed. */
function terminal() {
  const chunks: string[] = [];
  const io: CliIo = {
    line: async (question) => {
      chunks.push(`${question}${DEMO_USER}\n`);
      return DEMO_USER;
    },
    // A password is typed without an echo.
    secret: async (question) => {
      chunks.push(`${question}\n`);
      return DEMO_PASSWORD;
    },
    // Answered with Enter, which takes the default.
    yesNo: async (question, defaultYes = false) => {
      chunks.push(`${question} ${defaultYes ? '[Y/n]' : '[y/N]'}\n`);
      return defaultYes;
    },
    out: (text) => void chunks.push(text),
    err: (text) => void chunks.push(text),
  };
  return { io, text: () => chunks.join('') };
}

/** Splits a command line into words; double quotes keep a query together. */
function words(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|(\S+)/gu)].map((match) => match[1] ?? match[2]);
}

/**
 * Runs one command the way src/index.ts dispatches it, with the terminal and the network stood in for.
 * A command the entry point does not know fails here, so a renamed command cannot keep its old example.
 */
async function runCommand(line: string, home: string, landscape: DemoLandscape, io: CliIo): Promise<number> {
  const [binary, command, ...rest] = words(line);
  if (binary !== 'mcp-abap-adt' || !CLI_COMMANDS.includes(command)) {
    throw new Error(`"${line}" is not a command of this server.`);
  }
  const { values, positionals } = parseArgs({
    args: rest,
    options: { from: { type: 'string' }, login: { type: 'boolean' } },
    allowPositionals: true,
  });
  const deps = { io, rcDir: home, env: {}, fetch: landscape.fetch };
  switch (command) {
    case 'setup':
      return setup({ from: values.from }, deps);
    case 'config':
      return configCommand({ key: positionals[0], value: positionals[1] }, deps);
    case 'sources':
      return sources({ action: positionals[0], name: positionals[1] }, deps);
    case 'policy':
      return positionals[0] === 'explain'
        ? explain({ system: positionals[1], target: positionals.slice(2).join(' ') }, deps)
        : policy({}, deps);
    case 'doctor':
      // Whether the OS trust store loads depends on the machine, so the answer is fixed.
      return doctor(
        { login: values.login === true },
        { io, probeFetch: landscape.fetch, loginFetch: landscape.fetch, ensureTrustStore: () => true },
      );
    default:
      throw new Error(`The examples do not know how to run "${command}" yet.`);
  }
}

interface AuditLine {
  time: string;
  tool: string;
  system?: string;
  decision: 'allowed' | 'refused';
  reason?: string;
  subject: Record<string, unknown>;
}

/** What a call is about, for the landing page: the tables of a read, or else the object it names. */
function subjectOf(call: ToolCall, logged: AuditLine | undefined): string | undefined {
  const tables = logged?.subject.tables;
  if (Array.isArray(tables)) return tables.join(', ');
  const named = Object.entries(call.arguments).find(([key]) => key.endsWith('_name'));
  return typeof named?.[1] === 'string' ? named[1] : undefined;
}

export async function generateExamples(): Promise<Examples> {
  // Resolved, so that the path the commands print is the one replaced by `~` below.
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-abap-adt-examples-')));
  const landscape = createDemoLandscape();
  const keychain = memoryKeychain();
  const auditFile = join(home, '.mcp-abap-adt', 'audit', `${START.toISOString().slice(0, 7)}.jsonl`);
  const tidy = (text: string) => tidyPaths(text, home);
  const calls: Examples['summary']['calls'] = {};

  // The commands and the server look the keychain module up themselves, so it is replaced where they find it.
  vi.doMock('@zowe/secrets-for-zowe-sdk', () => ({ keyring: keychain }));
  vi.useFakeTimers({ toFake: ['Date'], now: START });

  // `doctor` reads the environment and the working directory of the process, like a command typed in a terminal.
  // Both are pointed at the scratch home, so that no configuration of the machine reaches an example.
  const savedEnv = { ...process.env };
  const savedCwd = process.cwd();
  for (const key of Object.keys(process.env)) {
    if (/^(?:MCP_ABAP_ADT_|SAP_)/u.test(key)) delete process.env[key];
  }
  Object.assign(process.env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home });
  process.chdir(home);

  const readAudit = (): AuditLine[] =>
    existsSync(auditFile)
      ? readFileSync(auditFile, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as AuditLine)
      : [];

  // Every logged call is a few seconds after the one before.
  let logged = 0;
  const clock = () => new Date(START.getTime() + 41_000 + logged++ * 2_837);

  const runCli = async (example: CliExample): Promise<Example> => {
    for (const system of example.down ?? []) landscape.down.add(system);
    const commands: Array<{ command: string; exitCode: number }> = [];
    const transcript: string[] = [];
    for (const command of example.commands) {
      const screen = terminal();
      // oxlint-disable-next-line no-await-in-loop -- one command after the other, as typed
      const exitCode = await runCommand(command, home, landscape, screen.io);
      commands.push({ command, exitCode });
      // A prompt ends in a space the terminal shows as nothing; an editor would strip it from the file anyway.
      transcript.push(`$ ${command}\n${tidy(screen.text()).replaceAll(/[ \t]+$/gmu, '')}`);
    }
    landscape.down.clear();
    const text = transcript.join('\n');
    const requests = landscape.takeRequests().map(tidy);
    return {
      name: example.name,
      meta: { title: example.title, kind: 'cli', commands, ...(requests.length > 0 ? { requests } : {}) },
      blocks: [{ language: TERMINAL, text }],
    };
  };

  const runTools = async (example: ToolExample): Promise<Example> => {
    // Loaded and wired as src/index.ts does for an MCP client, with the systems and the clock stood in for.
    const loaded = await loadAppConfig({ homeDir: home, cwd: home, configDir: home, env: {} });
    if (loaded.errors.length > 0) {
      throw new Error(`The demo configuration has problems: ${loaded.errors.map((error) => error.message).join(' ')}`);
    }
    const registry = new ConnectionRegistry(loaded, { fetch: landscape.fetch });
    const audit = new AuditLog(registry.audit ?? { enabled: false, dir: '', required: false }, clock);
    const client = new Client({ name: 'examples', version: '1.0.0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientSide), createServer(registry, { audit }).connect(serverSide)]);

    const summary: CallSummary[] = [];
    const requests: string[] = [];
    const blocks: Example['blocks'] = [];
    try {
      for (const call of example.calls) {
        const before = readAudit().length;
        // oxlint-disable-next-line no-await-in-loop -- one call after the other, so the log keeps their order
        const result = (await client.callTool({ name: call.tool, arguments: call.arguments })) as {
          isError?: boolean;
          content: Array<{ text: string }>;
        };
        const entry = readAudit()[before];
        const isError = result.isError === true;
        summary.push({
          tool: call.tool,
          system: entry?.system ?? (typeof call.arguments.system === 'string' ? call.arguments.system : undefined),
          subject: subjectOf(call, entry),
          decision: entry?.decision,
        });
        requests.push(...landscape.takeRequests().map(tidy));
        blocks.push(
          { language: 'json', label: call.tool, text: JSON.stringify(call.arguments, null, 2) },
          {
            language: answerLanguage(result.content[0].text),
            label: isError ? 'Result, isError: true' : 'Result',
            text: tidy(result.content[0].text),
          },
        );
      }
    } finally {
      await client.close();
      await registry.closeAll();
      setLogSink(undefined);
    }
    calls[example.name] = summary;
    return {
      name: example.name,
      meta: { title: example.title, kind: 'tool', ...(requests.length > 0 ? { requests } : {}) },
      blocks,
    };
  };

  try {
    const examples: Example[] = [
      {
        name: 'team-file',
        meta: { title: 'The team file of the examples', kind: 'file' },
        blocks: [{ language: 'jsonc', label: 'sap-systems.jsonc', text: teamFileText() }],
      },
    ];
    for (const example of [...SETUP, ...COMMANDS]) {
      // oxlint-disable-next-line no-await-in-loop -- the examples build on each other
      examples.push(await runCli(example));
    }
    for (const example of TOOLS) {
      // oxlint-disable-next-line no-await-in-loop -- in order, so the audit log reads like a session
      examples.push(await runTools(example));
    }

    const entries = readAudit();
    examples.push({
      name: 'audit-log',
      meta: { title: 'The audit log the tool calls of the examples left', kind: 'log' },
      blocks: [{ language: 'jsonl', label: tidy(auditFile), text: tidy(readFileSync(auditFile, 'utf8')) }],
    });

    if (landscape.unexpected.length > 0) {
      throw new Error(`The demo landscape was asked what it has no answer to:\n${landscape.unexpected.join('\n')}`);
    }
    return {
      files: new Map(examples.map((example) => [`${example.name}.md`, render(example)])),
      summary: { calls, audit: entries.map(({ time, tool, system, decision }) => ({ time, tool, system, decision })) },
    };
  } finally {
    process.chdir(savedCwd);
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
    vi.useRealTimers();
    vi.doUnmock('@zowe/secrets-for-zowe-sdk');
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
