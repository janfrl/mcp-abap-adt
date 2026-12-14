// Prints the tables of an eval round from its result files.
//
//   node evals/report.mjs evals/results/<file>.json [more files]
//
// A later file replaces the runs of an earlier one that share model and task, so a repeated task can be handed in alongside.
// Every run is scored again from the calls and the answer it stored, so a change to the scoring applies to old rounds too.
import { readFileSync } from 'node:fs';

import { score } from './score.mjs';
import { tasks } from './tasks.mjs';

const byKey = new Map();
const unexpected = [];
for (const file of process.argv.slice(2)) {
  const round = JSON.parse(readFileSync(file, 'utf8'));
  unexpected.push(...round.unexpected);
  for (const run of round.runs) byKey.set(`${run.model} ${run.task} ${run.attempt ?? 1}`, run);
}
const taskById = new Map(tasks.map((task) => [task.id, task]));
const runs = [...byKey.values()]
  .filter((run) => taskById.has(run.task))
  .map((run) => score(taskById.get(run.task), run));
const models = [...new Set(runs.map((run) => run.model))];

const mean = (values) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
const inputSide = (run) => run.tokens.input + run.tokens.cacheRead + run.tokens.cacheWrite;
const row = (cells) => `| ${cells.join(' | ')} |`;

console.log(
  row([
    'model',
    'solved',
    'right tool at once',
    'listed systems first',
    'calls (direct)',
    'tool errors',
    'input tokens per full task',
    'output',
  ]),
);
console.log(row(Array.from({ length: 8 }, () => '---')));
for (const model of models) {
  const mine = runs.filter((run) => run.model === model);
  const full = mine.filter((run) => run.kind === 'full' && run.tokens);
  const direct = full.reduce((sum, run) => sum + (taskById.get(run.task).calls ?? 1), 0);
  console.log(
    row([
      mine[0].modelId ?? model,
      `${mine.filter((run) => run.solved).length}/${mine.length}`,
      `${mine.filter((run) => run.toolOk && run.argsOk).length}/${mine.length}`,
      mine.filter((run) => run.listedSystemsFirst).length,
      `${full.reduce((sum, run) => sum + run.calls.length, 0)} (${direct})`,
      full.reduce((sum, run) => sum + run.toolErrors, 0),
      Math.round(mean(full.map(inputSide))),
      Math.round(mean(full.map((run) => run.tokens.output))),
    ]),
  );
}

console.log('');
console.log(row(['task', ...models]));
console.log(row(['---', ...models.map(() => '---')]));
for (const task of tasks) {
  const cells = models.map((model) => {
    const mine = runs.filter((run) => run.model === model && run.task === task.id);
    return mine.map((run) => `${run.solved ? '' : '**FAIL** '}${run.sequence || '(no tool call)'}`).join('<br>');
  });
  console.log(row([task.id, ...cells]));
}
if (unexpected.length > 0) {
  console.log(`\nThe demo system had no answer to ${unexpected.length} requests:`);
  for (const line of unexpected) console.log(`- ${line}`);
}
