'use strict';
/**
 * Test runner — `npm test`
 *
 * Runs every `test/*.test.js` in its own Node process, in alphabetical order,
 * and aggregates the results so one failing suite cannot hide another.
 * Each suite must exit non-zero on failure (see test/vault.test.js).
 *
 * Adding a suite = dropping a `<name>.test.js` file in this folder. No
 * registration step, no test framework dependency.
 *
 *   node test/run.js            # all suites
 *   node test/run.js vault      # only suites whose name matches "vault"
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const filter = process.argv[2] ? String(process.argv[2]).toLowerCase() : null;

const suites = fs
  .readdirSync(__dirname)
  .filter((f) => f.endsWith('.test.js'))
  .filter((f) => !filter || f.toLowerCase().includes(filter))
  .sort();

if (!suites.length) {
  console.error(filter ? `No test suite matches "${filter}".` : 'No *.test.js files found in test/.');
  process.exit(1);
}

const results = [];
const started = Date.now();

for (const file of suites) {
  const label = file.replace(/\.test\.js$/, '');
  process.stdout.write(`\n=== ${label} ===\n`);
  const r = spawnSync(process.execPath, [path.join(__dirname, file)], {
    stdio: 'inherit',
    cwd: path.resolve(__dirname, '..'),
    env: process.env,
  });
  results.push({ file, ok: r.status === 0, code: r.status, signal: r.signal });
}

const secs = ((Date.now() - started) / 1000).toFixed(1);
const bad = results.filter((r) => !r.ok);

console.log('\n' + '-'.repeat(56));
console.log(` suites: ${results.length}   passed: ${results.length - bad.length}   failed: ${bad.length}   (${secs}s)`);
if (bad.length) {
  for (const b of bad) console.log(`   FAILED  ${b.file}${b.signal ? ` (signal ${b.signal})` : ` (exit ${b.code})`}`);
  process.exit(1);
}
