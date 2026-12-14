// Runs an eval round: real models get tasks and solve them with the server's tools against the demo system.
//
//   node evals/run.mjs --server <path to dist/index.js> [--models haiku,sonnet] [--only id,id] [--parallel 4] [--label name] [--repeat 3] [--kind full]
//
// The demo system (tests/demo) answers ADT requests from files. Here it is put behind local HTTP ports,
// so the server under test is the real program with a config file, not a test double.
// Each task is one headless run of the Claude Code CLI that sees this MCP server and no other tool.
// Nothing of the user's own configuration reaches the server: it gets an empty home directory.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { score, targetCall } from './score.mjs';
import { tasks } from './tasks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};
const serverEntry = resolve(option('server', join(root, 'dist', 'index.js')));
const models = option('models', 'haiku,sonnet').split(',');
const only = option('only', '')?.split(',').filter(Boolean) ?? [];
const parallel = Number(option('parallel', '4'));
const label = option('label', 'round');
const budget = option('budget', '0.60');
const repeat = Number(option('repeat', '1'));
const kind = option('kind', '');
const SERVER_NAME = 'sap';
const TOOL_PREFIX = `mcp__${SERVER_NAME}__`;

if (!existsSync(serverEntry)) throw new Error(`no server at ${serverEntry}; build it or pass --server`);

// --- the demo system, compiled once from tests/demo -------------------------------------------------------------

const build = join(here, '.build');
function buildDemo() {
  rmSync(build, { recursive: true, force: true });
  const tsc = option('tsc', join(root, 'node_modules', 'typescript', 'bin', 'tsc'));
  try {
    execFileSync(
      process.execPath,
      [
        tsc,
        join(root, 'tests', 'demo', 'demoSystem.ts'),
        '--ignoreConfig',
        '--noCheck',
        '--outDir',
        build,
        '--rootDir',
        root,
      ].concat(['--module', 'nodenext', '--moduleResolution', 'nodenext', '--target', 'es2023']),
      { stdio: 'pipe' },
    );
  } catch (error) {
    // tsc exits non-zero for type errors it still emits through; only a missing output is fatal.
    if (!existsSync(join(build, 'tests', 'demo', 'demoSystem.js'))) throw error;
  }
  cpSync(join(root, 'tests', 'demo', 'system'), join(build, 'tests', 'demo', 'system'), { recursive: true });
}
buildDemo();
const demo = await import(pathToFileURL(join(build, 'tests', 'demo', 'demoSystem.js')).href);
const { DEMO_USER, DEMO_PASSWORD } = await import(pathToFileURL(join(build, 'tests', 'demo', 'keychain.js')).href);
const landscape = demo.createDemoLandscape();

/** One local port per demo system; the demo tells its systems apart by host name. */
function serve(system) {
  return new Promise((done) => {
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      try {
        const answer = await landscape.fetch(`https://${system}.example.com:44300${request.url}`, {
          method: request.method,
          headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        response.writeHead(answer.status, Object.fromEntries(answer.headers));
        response.end(await answer.text());
      } catch (error) {
        response.writeHead(502);
        response.end(String(error));
      }
    });
    server.listen(0, '127.0.0.1', () => done({ server, port: server.address().port }));
  });
}

const work = join(here, '.work');
rmSync(work, { recursive: true, force: true });
const home = join(work, 'home');
const cwd = join(work, 'cwd');
mkdirSync(home, { recursive: true });
mkdirSync(cwd, { recursive: true });

const ports = {};
const servers = [];
for (const system of ['dev', 'qas', 'prd']) {
  const { server, port } = await serve(system);
  servers.push(server);
  ports[system] = port;
}

// The rules of the demo team file, as local configuration.
const system = (name, client, role) => ({
  url: `http://127.0.0.1:${ports[name]}`,
  client,
  role,
  username: DEMO_USER,
  password: DEMO_PASSWORD,
});
const configFile = join(work, 'demo.config.json');
writeFileSync(
  configFile,
  JSON.stringify(
    {
      defaultSystem: 'dev',
      systems: {
        dev: system('dev', '100', 'development'),
        qas: system('qas', '200', 'qa'),
        prd: system('prd', '300', 'production'),
      },
      roles: {
        development: { fields: { hide: ['KNA1-NAME1', 'element:STCEG'] } },
        qa: { tables: { deny: ['class:A', 'USR*'], except: ['ZI_CUSTOMER_COUNTRY'] } },
        production: { blocked: true },
      },
    },
    null,
    2,
  ),
);

const mcpConfigFile = join(work, 'mcp.json');
writeFileSync(
  mcpConfigFile,
  JSON.stringify({
    mcpServers: {
      [SERVER_NAME]: {
        command: process.execPath,
        args: [serverEntry],
        env: {
          MCP_ABAP_ADT_CONFIG: configFile,
          HOME: home,
          USERPROFILE: home,
          XDG_CONFIG_HOME: join(home, '.config'),
          APPDATA: join(home, 'AppData', 'Roaming'),
          SAP_URL: '',
          SAP_USERNAME: '',
          SAP_PASSWORD: '',
          SAP_CLIENT: '',
          MCP_ABAP_ADT_CONFIG_JSON: '',
          MCP_ABAP_ADT_SOURCES: join(home, 'sources'),
        },
      },
    },
  }),
);

// --dry checks the set-up without a model: it calls a few tools through an MCP client and prints the start of each answer.
if (argv.includes('--dry')) {
  const sdk = option('sdk', join(root, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client'));
  const { Client } = await import(pathToFileURL(join(sdk, 'index.js')).href);
  const { StdioClientTransport } = await import(pathToFileURL(join(sdk, 'stdio.js')).href);
  const client = new Client({ name: 'eval-dry-run', version: '1.0.0' });
  const { command, args, env } = JSON.parse(
    JSON.stringify({ command: process.execPath, args: [serverEntry], env: {} }),
  );
  Object.assign(env, process.env, {
    MCP_ABAP_ADT_CONFIG: configFile,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    APPDATA: join(home, 'AppData', 'Roaming'),
    SAP_URL: '',
    SAP_USERNAME: '',
    SAP_PASSWORD: '',
    SAP_CLIENT: '',
    MCP_ABAP_ADT_CONFIG_JSON: '',
    MCP_ABAP_ADT_SOURCES: join(home, 'sources'),
  });
  await client.connect(new StdioClientTransport({ command, args, env, cwd }));
  const calls = [
    ['ListSystems', {}],
    ['GetClass', { class_name: 'ZCL_SALES_ORDER' }],
    ['GetTableContents', { table_name: 'KNA1', max_rows: 3 }],
    ['ExecuteQuery', { query: "SELECT KUNNR, ORT01 FROM KNA1 WHERE LAND1 = 'DE'" }],
    ['GetTableContents', { table_name: 'KNA1', system: 'qas' }],
    ['ExecuteQuery', { query: 'SELECT * FROM ZI_CUSTOMER_COUNTRY', system: 'qas' }],
    ['GetClass', { class_name: 'ZCL_SALES_ORDER', system: 'prd' }],
    ['GetWhereUsed', { object_type: 'class', object_name: 'ZCL_SALES_ORDER' }],
    ['GetAtcFindings', { object_type: 'class', object_name: 'ZCL_SALES_ORDER' }],
    ['GetCDSView', { cds_view_name: 'ZI_SALESORDER' }],
    ['GetProgram', { program_name: 'ZREPORT_GIBT_ES_NICHT' }],
  ];
  for (const [name, input] of calls) {
    const result = await client.callTool({ name, arguments: input });
    const text = String(result.content[0]?.text ?? '').replaceAll('\n', ' | ');
    console.log(`${result.isError ? 'ERR ' : 'ok  '} ${name} ${JSON.stringify(input)}\n     ${text.slice(0, 170)}`);
  }
  await client.close();
  for (const server of servers) server.close();
  if (landscape.unexpected.length > 0)
    console.log(`no answer in the demo system:\n  ${landscape.unexpected.join('\n  ')}`);
  process.exit(0);
}

// --- one run -------------------------------------------------------------------------------------------------

const claude = option('claude', process.platform === 'win32' ? 'claude.exe' : 'claude');

function runTask(task, model, mcpConfig = mcpConfigFile) {
  return new Promise((done) => {
    const args = ['-p', '--model', model, '--output-format', 'stream-json', '--verbose']
      .concat([
        '--mcp-config',
        mcpConfig,
        '--strict-mcp-config',
        '--tools',
        '',
        '--allowedTools',
        `mcp__${SERVER_NAME}`,
      ])
      .concat(['--setting-sources', 'project', '--disable-slash-commands', '--no-session-persistence'])
      .concat(['--max-budget-usd', budget]);
    const env = {
      ...process.env,
      // The CLI connects to MCP servers in the background by default, and the first turn would start without the tools.
      MCP_CONNECTION_NONBLOCKING: 'false',
      // A plugin marketplace the CLI cannot reach must fail quietly instead of opening a sign-in window per run.
      GCM_INTERACTIVE: 'never',
      GIT_TERMINAL_PROMPT: '0',
    };
    const child = spawn(claude, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const run = { task: task.id, kind: task.kind, model, calls: [], toolErrors: 0, answer: '', stopped: false };
    let buffer = '';
    let stderr = '';
    const started = Date.now();
    const timer = setTimeout(() => {
      run.timedOut = true;
      child.kill();
    }, 240_000);

    const onEvent = (event) => {
      if (event.type === 'system' && event.subtype === 'init') {
        run.modelId = event.model;
        run.toolsOffered = (event.tools ?? []).length;
        run.otherTools = (event.tools ?? []).filter((name) => !name.startsWith(TOOL_PREFIX));
        run.serverStatus = (event.mcp_servers ?? []).map((s) => `${s.name}:${s.status}`).join(',');
      } else if (event.type === 'assistant') {
        for (const block of event.message?.content ?? []) {
          if (block.type !== 'tool_use') continue;
          run.calls.push({ tool: block.name.replace(TOOL_PREFIX, ''), input: block.input });
        }
        // A choice task is scored on the tool it picks, so the rest of the run would only cost tokens.
        const picked = targetCall(task, run.calls);
        if (
          task.kind === 'choice' &&
          picked &&
          (picked.tool !== 'ListSystems' || task.first.includes('ListSystems')) &&
          !run.stopped
        ) {
          run.stopped = true;
          child.kill();
        }
      } else if (event.type === 'user') {
        for (const block of event.message?.content ?? []) {
          if (block.type === 'tool_result' && block.is_error) run.toolErrors += 1;
        }
      } else if (event.type === 'result') {
        run.answer = event.result ?? '';
        run.turns = event.num_turns;
        run.costUsd = event.total_cost_usd;
        run.resultSubtype = event.subtype;
        const usage = event.usage ?? {};
        run.tokens = {
          input: usage.input_tokens ?? 0,
          cacheRead: usage.cache_read_input_tokens ?? 0,
          cacheWrite: usage.cache_creation_input_tokens ?? 0,
          output: usage.output_tokens ?? 0,
        };
      }
    };

    child.stdout.on('data', (data) => {
      buffer += data;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        try {
          onEvent(JSON.parse(line));
        } catch {
          // Not an event line.
        }
      }
    });
    child.stderr.on('data', (data) => (stderr += data));
    child.on('close', (code) => {
      clearTimeout(timer);
      run.seconds = Math.round((Date.now() - started) / 100) / 10;
      if (code !== 0 && !run.stopped) run.exit = `${code} ${stderr.trim().split('\n').at(-1) ?? ''}`.trim();
      done(score(task, run));
    });
    child.stdin.end(task.prompt);
  });
}

// --baseline measures what the tool definitions cost: the same one-word task with the server and without it.
if (argv.includes('--baseline')) {
  const emptyConfig = join(work, 'mcp-empty.json');
  writeFileSync(emptyConfig, JSON.stringify({ mcpServers: {} }));
  const task = { id: 'baseline', kind: 'full', prompt: 'Antworte nur mit dem Wort: ok', first: [], calls: 0 };
  const inputSide = (run) => run.tokens.input + run.tokens.cacheRead + run.tokens.cacheWrite;
  for (const model of models) {
    const [withServer, without] = await Promise.all([runTask(task, model), runTask(task, model, emptyConfig)]);
    const cost = inputSide(withServer) - inputSide(without);
    console.log(
      `${model}: ${inputSide(withServer)} input tokens with the ${withServer.toolsOffered} tools, ${inputSide(without)} without: the definitions cost ${cost}`,
    );
  }
  for (const server of servers) server.close();
  process.exit(0);
}

// --- the round -------------------------------------------------------------------------------------------------

const jobs = [];
for (const model of models) {
  for (const task of tasks) {
    if (only.length > 0 && !only.includes(task.id)) continue;
    if (kind && task.kind !== kind) continue;
    for (let attempt = 1; attempt <= repeat; attempt++) jobs.push({ task, model, attempt });
  }
}
console.log(
  `${jobs.length} runs: ${models.join(', ')} on ${new Set(jobs.map((job) => job.task.id)).size} tasks, ${parallel} at a time`,
);

const runs = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    const run = await runTask(job.task, job.model);
    run.attempt = job.attempt;
    runs.push(run);
    console.log(
      `${run.solved ? 'ok  ' : 'FAIL'} ${run.model.padEnd(17)} ${run.task.padEnd(24)} ${run.sequence || '(no tool call)'}${run.exit ? `  [exit ${run.exit}]` : ''}`,
    );
  }
}
await Promise.all(Array.from({ length: parallel }, worker));
for (const server of servers) server.close();

const order = new Map(tasks.map((task, index) => [task.id, index]));
runs.sort((a, b) => a.model.localeCompare(b.model) || order.get(a.task) - order.get(b.task));

const resultsDir = join(here, 'results');
mkdirSync(resultsDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const base = join(resultsDir, `${stamp}-${label}`);
writeFileSync(
  `${base}.json`,
  `${JSON.stringify({ date: stamp, label, server: option('server-label', serverEntry), unexpected: landscape.unexpected, runs }, null, 2)}\n`,
);
console.log(`\nwritten: ${base}.json`);
if (landscape.unexpected.length > 0)
  console.log(`the demo system had no answer to ${landscape.unexpected.length} requests`);
