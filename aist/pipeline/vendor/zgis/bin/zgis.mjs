#!/usr/bin/env node
// Checks the Node.js version before loading anything that needs a newer
// release, then runs the zgis command line.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 15)) {
  process.stderr.write(
    'zgis는 Node.js 22.15 이상에서 실행돼요. 지금 버전은 ' + process.versions.node + '이에요.\n'
    + 'zgis needs Node.js 22.15 or later. This is Node.js ' + process.versions.node + '.\n',
  );
  process.exit(2);
}
const { main } = await import('../src/cli/main.mjs');
process.exitCode = await main(process.argv.slice(2));
