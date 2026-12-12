import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { buildAistRelease } from '../aist-release.mjs';
import { validateContract } from '../render-installers.mjs';

const work = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'zuku-aist-install-')));
test.after(() => fs.rm(work, { recursive: true, force: true }));
const { name, version, bin, engines } = JSON.parse(await fs.readFile(new URL('../../../package.json', import.meta.url)));
const pkg = path.join(work, 'package');
const archive = path.join(work, 'cli.tgz');
const out = path.join(work, 'release');
const url = `https://git.zuku.kr/cli/${version}/zuku-cli-${version}.tgz`;
await fs.mkdir(path.join(pkg, 'aist'), { recursive: true });
await fs.writeFile(path.join(pkg, 'package.json'), JSON.stringify({ name, version, bin, engines }));
await fs.writeFile(path.join(pkg, 'index.mjs'), 'console.log("Aist installer fixture")\n');
for (const file of ['LICENSE', 'NOTICE', 'index.mjs']) await fs.writeFile(path.join(pkg, 'aist', file), 'fixture\n');
execFileSync('tar', ['-czf', archive, '-C', work, 'package']);
await buildAistRelease(archive, out);
const installer = await fs.readFile(path.join(out, 'install.sh'), 'utf8');

test('Aist CLI release binds the versioned URL, all hashes, both launchers and an immutable archive', async () => {
  const contract = JSON.parse(await fs.readFile(path.join(out, 'installer-contract.json')));
  assert.equal(contract.cli.url, url);
  assert.equal(contract.studio, undefined);
  assert.equal(Object.keys(contract.node.artifacts).length, 6);
  for (const other of [url + '?x', url.replace('git.', ''), url.replace('/cli/', '/other/'), url.replace(version, '0.0.1')]) {
    assert.throws(() => validateContract({ ...contract, cli: { ...contract.cli, url: other } }));
  }
  const duplicate = path.join(work, 'repeat');
  await buildAistRelease(archive, duplicate);
  const sums = await fs.readFile(path.join(out, 'SHA256SUMS'), 'utf8');
  assert.equal(await fs.readFile(path.join(duplicate, 'SHA256SUMS'), 'utf8'), sums);
  const files = sums.trimEnd().split('\n');
  assert.equal(files.length, 4);
  for (const line of files) {
    const [digest, file] = line.split('  ');
    assert.equal(createHash('sha256').update(await fs.readFile(path.join(out, file))).digest('hex'), digest);
  }
  assert.deepEqual(await fs.readFile(path.join(out, path.basename(url))), await fs.readFile(archive));
  await assert.rejects(buildAistRelease(archive, out));
  assert.equal(await fs.readFile(path.join(out, 'install.sh'), 'utf8'), installer);
});

test('piped Bash install waits for complete input and verifies the CLI before replacing either alias', async () => {
  const home = path.join(work, '한글 home');
  const fake = path.join(work, 'bin');
  await fs.mkdir(home);
  await fs.mkdir(fake);
  await fs.writeFile(path.join(fake, 'curl'), `#!/bin/sh
set -eu
while [ "$#" -gt 2 ]; do shift; done
[ "$2" = "${url}" ] || exit 88
echo requested >> "$HOME/requests"
cp "$ARCHIVE" "$1"
`, { mode: 0o755 });
  const run = (input, args = [], overrides = {}) => spawnSync('bash', ['-s', '--', '--no-node', ...args], {
    cwd: work, input, encoding: 'utf8',
    env: { ...process.env, HOME: home, NODE_OPTIONS: '', PATH: fake + ':' + process.env.PATH, ARCHIVE: archive, ...overrides },
  });
  assert.notEqual(run(installer.slice(0, installer.lastIndexOf('zuku_success=1'))).status, 0);
  assert.notEqual(run(installer, ['--dry-run', '--prefix', '///']).status, 0);
  assert.equal(run(installer, ['--dry-run']).status, 0);
  assert.deepEqual(await fs.readdir(home), []);
  const installed = run(installer);
  assert.equal(installed.status, 0, installed.stderr);
  const corrupt = run(installer, [], { ARCHIVE: path.join(out, 'SHA256SUMS') });
  assert.notEqual(corrupt.status, 0);
  assert.match(corrupt.stderr, /checksum mismatch/);
  for (const command of ['zuku', 'zukujs']) {
    const launcher = path.join(home, '.local', 'bin', command);
    assert.equal(execFileSync(launcher, ['--version'], { encoding: 'utf8' }).trim(), 'Aist installer fixture');
  }
  assert.equal(await fs.readFile(path.join(home, 'requests'), 'utf8'), 'requested\nrequested\n');
});

test('Aist accepts Node.js 22.15.0+ and selects the pinned runtime for older versions', async () => {
  const fake = path.join(work, 'node-versions');
  await fs.mkdir(fake);
  await fs.writeFile(path.join(fake, 'node'), `#!/bin/sh
[ "$1" = -p ] || exit 88
exec "$REAL_NODE" -p "Object.defineProperty(process.versions, 'node', {value:process.env.TEST_NODE}); $2"
`, { mode: 0o755 });
  const run = (version, args) => spawnSync('bash', ['-s', '--', '--dry-run', ...args], {
    input: installer, encoding: 'utf8',
    env: { ...process.env, HOME: work, PATH: fake + ':' + process.env.PATH, REAL_NODE: process.execPath, TEST_NODE: version },
  });
  for (const version of ['22.15.0', '24.0.0']) assert.equal(run(version, ['--no-node']).status, 0);
  for (const version of ['20.19.0', '22.14.0']) {
    assert.notEqual(run(version, ['--no-node']).status, 0);
    assert.match(run(version, []).stderr, /Node\.js 22\.22\.3 will be installed/);
  }
});
