import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aistArchiveUrl, renderInstallers, validateContract } from './render-installers.mjs';

// https://nodejs.org/dist/v22.22.3/SHASUMS256.txt, matching the Studio runtime.
const nodeVersion = '22.22.3';
const checksums = {
  'darwin-arm64': '0da7ff74ef8611328c8212f17943368713a2ad953fb7d89a8c8a0eae87c23207',
  'darwin-x64': '45830ba752fa0d892c6dcd640946669801293cac820a33591ded40ac075198ec',
  'linux-arm64': 'cc8bc82b2dd0b595c3b95a4c3c9c8c350907cff011afbdee3d1379e812e1e3e3',
  'linux-x64': 'c7a10d6816da8eaaa7534dd73c71c6e2b2c391dbbf845e364902d156615dd1b8',
  'win-arm64': '00be129a09e8872cd52d3bb8bba12412c5733d2224123a482a2dca4a6fbf2586',
  'win-x64': '6c8d54f635feff4df76c2ca80f45332eb2ff57d25226edce36592e51a177ee33',
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function releaseContract(bytes) {
  // Check the exact bytes that will be served. Never extract or execute package contents.
  const tar = args => execFileSync('tar', args, { input: bytes, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const pkg = JSON.parse(tar(['-xzOf', '-', 'package/package.json']));
  const source = JSON.parse(await fs.readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  if (pkg.name !== '@zuku/cli' || pkg.version !== source.version || pkg.engines?.node !== '>=22.15.0' ||
      pkg.bin?.zuku !== './index.mjs' || pkg.bin?.zukujs !== './index.mjs') {
    throw Error('Expected the current @zuku/cli archive with both launchers and Node.js >=22.15.0.');
  }
  const files = new Set(tar(['-tzf', '-']).split('\n'));
  const required = ['index.mjs', 'aist/index.mjs', 'aist/LICENSE', 'aist/NOTICE',
    ...Object.keys(pkg.dependencies ?? {}).map(name => `node_modules/${name}/package.json`)];
  for (const name of required) {
    if (!files.has('package/' + name)) throw Error(`Missing file for offline installation: ${name}`);
  }
  const artifacts = {};
  for (const [platform, checksum] of Object.entries(checksums)) {
    const ext = platform.startsWith('win-') ? 'zip' : 'tar.gz';
    const url = `https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-${platform}.${ext}`;
    artifacts[platform] = { url, sha256: checksum };
  }
  return validateContract({
    schema: 'zukujs-installer/1',
    cli: { name: pkg.name, version: pkg.version, url: aistArchiveUrl(pkg.version), sha256: sha256(bytes) },
    node: { version: nodeVersion, artifacts },
  });
}

export async function buildAistRelease(tarball, outputDirectory) {
  const bytes = await fs.readFile(tarball);
  const contract = await releaseContract(bytes);
  const archiveName = path.basename(contract.cli.url);
  const out = path.resolve(outputDirectory);
  await fs.mkdir(path.dirname(out), { recursive: true });
  const stage = await fs.mkdtemp(out + '.tmp-');
  try {
    const file = path.join(stage, 'installer-contract.json');
    await fs.writeFile(file, JSON.stringify(contract, null, 2) + '\n');
    await fs.writeFile(path.join(stage, archiveName), bytes);
    await renderInstallers(file, stage);
    const lines = [];
    for (const name of (await fs.readdir(stage)).sort()) {
      lines.push(`${sha256(await fs.readFile(path.join(stage, name)))}  ${name}\n`);
    }
    await fs.writeFile(path.join(stage, 'SHA256SUMS'), lines.join(''));
    // An existing non-empty release is immutable, even if the version matches.
    await fs.rename(stage, out);
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
  return contract.cli;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) throw Error('Usage: node scripts/installers/aist-release.mjs TARBALL OUTDIR');
  console.log(JSON.stringify(await buildAistRelease(process.argv[2], process.argv[3])));
}
