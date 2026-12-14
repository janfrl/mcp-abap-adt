// The release, as one command: changelogen decides the version and writes the
// changelog; this wrapper then folds everything else into the same release
// commit, because changelogen only touches package.json and CHANGELOG.md.
//
// server.json, the MCP registry manifest, carries the version twice and went
// stale for several releases while that was left to hand. pnpm-lock.yaml
// holds no version of the package itself, so it needs nothing.
//
// RELEASE_NOTES.md, when it exists, is the hand-written part of a release:
// highlights, what to watch out for, how to upgrade. changelogen has no place
// for one, so its text goes right under the heading of the new section, above
// the compare link and the generated lists. The file is removed in the same
// commit, which leaves the name free for the next release.
// `changelogen gh release` builds the GitHub release from that section, so
// the changelog and the GitHub release carry the same text.
//
// Everything here happens locally before any push, which is what makes the
// amend and the tag move safe.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const NOTES_FILE = 'RELEASE_NOTES.md';

function run(command) {
  execSync(command, { stdio: 'inherit' });
}

/** Sets the version fields `paths` points at; returns whether anything changed. */
function sync(file, version, paths) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  let changed = false;
  for (const path of paths) {
    const parent = path.slice(0, -1).reduce((node, key) => node[key], json);
    const key = path.at(-1);
    if (parent[key] !== version) {
      parent[key] = version;
      changed = true;
    }
  }
  if (changed) writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  return changed;
}

/**
 * The text of the notes file; undefined without one.
 * Read before anything is committed, so that a file changelogen would misread stops the release early:
 * it takes every heading that holds a version number for the start of a release.
 */
function readNotes() {
  if (!existsSync(NOTES_FILE)) return undefined;
  const notes = readFileSync(NOTES_FILE, 'utf8').trim();
  const misread = notes.split('\n').find((line) => /^#{2,}\s.*\d+\.\d+\.\d+/.test(line));
  if (misread) {
    throw new Error(`${NOTES_FILE} has a heading with a version number, which would split the changelog section: ${misread}`);
  }
  return notes;
}

/** Moves the notes right under the heading of the version's section; returns whether there were any. */
function moveNotes(version, notes) {
  if (notes === undefined) return false;
  if (notes) {
    const lines = readFileSync('CHANGELOG.md', 'utf8').split('\n');
    const heading = lines.indexOf(`## v${version}`);
    if (heading === -1) throw new Error(`CHANGELOG.md has no section "## v${version}" to put ${NOTES_FILE} into.`);
    lines.splice(heading + 1, 0, '', ...notes.split('\n'));
    writeFileSync('CHANGELOG.md', lines.join('\n'));
  }
  run(`git rm --quiet ${NOTES_FILE}`);
  return Boolean(notes);
}

const notes = readNotes();
run('pnpm exec changelogen --release --clean');

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const changed = [
  sync('server.json', version, [['version'], ['packages', 0, 'version']]) && 'server.json',
  moveNotes(version, notes) && 'CHANGELOG.md',
].filter(Boolean);

// A notes file that was empty is removed as well, so the index can differ without an entry in `changed`.
const staged = execSync('git diff --cached --name-only', { encoding: 'utf8' }).trim();
if (changed.length === 0 && !staged) {
  console.log(`Every version field already at ${version}, and no ${NOTES_FILE} to move.`);
} else {
  if (changed.length > 0) run(`git add ${changed.join(' ')}`);
  run('git commit --amend --no-edit');
  // The amend changed the commit hash, so the tag changelogen just created
  // points at a dropped commit; recreate it the way changelogen does.
  run(`git tag -f -am "v${version}" "v${version}"`);
  if (changed.includes('server.json')) console.log(`server.json synced to ${version} inside the release commit.`);
  if (changed.includes('CHANGELOG.md')) console.log(`${NOTES_FILE} moved into the changelog section of ${version}.`);
}

console.log('\nReview the release commit and tag, then push and publish yourself.');
console.log(`For the GitHub release, after the push: pnpm exec changelogen gh release v${version}`);
