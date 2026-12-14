import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { generateExamples } from '../demo/generate.js';

// The documentation shows what the server answers and what the commands print.
// Those examples are not written by hand: tests/demo/generate.ts runs the code against a demo landscape.
// This test compares the result with the files in docs/examples and with docs/app/data/examples.json, from which the landing page takes its calls.
// A change in behaviour or wording therefore fails here, with the difference, until the files are written again and the change is committed with them.

const directory = fileURLToPath(new URL('../../docs/examples/', import.meta.url));

const how = (file: string) =>
  `docs/${file} no longer matches what the code produces. ` +
  'If the change is intended, run `pnpm run examples` and commit the files it writes.';

describe('the examples in the documentation', () => {
  it('are what the code produces against the demo landscape', { timeout: 60_000 }, async () => {
    const { files: examples, summary } = await generateExamples();

    await expect
      .soft(`${JSON.stringify(summary, null, 2)}\n`, how('app/data/examples.json'))
      .toMatchFileSnapshot('../../docs/app/data/examples.json');
    for (const [name, content] of examples) {
      // oxlint-disable-next-line no-await-in-loop -- soft, so one run reports every file that differs
      await expect.soft(content, how(`examples/${name}`)).toMatchFileSnapshot(`../../docs/examples/${name}`);
    }
    // A file left over from an example that no longer exists would stay on the site.
    // Nothing writes those away, so they are named here to be deleted by hand.
    const present = existsSync(directory) ? readdirSync(directory) : [];
    expect(
      present.filter((name) => !examples.has(name)),
      'Files in docs/examples that no example produces any more; delete them.',
    ).toEqual([]);
  });
});
