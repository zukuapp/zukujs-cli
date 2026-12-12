#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { SDK_VERSION } from './pipeline/index.mjs';
import * as provider from './provider/siwc.mjs';
import { privacy, openBrowser, produce, reject, report } from './runtime.mjs';

const help = `ZUKU Aist · 로컬 게임 제작 · ZGIS ${SDK_VERSION}

  zuku aist web [--port 0] [--no-open] [--cert FILE --key FILE]
  zuku aist demo [--out my-example]             계정 없이 예제 빌드
  zuku login chatgpt [--profile default] [--reconsent]
  zuku aist status                             이 기기의 연결 상태
  zuku aist models                             사용 가능한 모델
  zuku aist create "게임 설명" --model ID --out 새폴더 --use-chatgpt-plan
  zuku logout chatgpt                          연결 해제
  zuku studio                                  https://aist.zuku.kr/local 연결

명령에 --json을 붙이면 결과를 JSON으로 받습니다. --profile로 계정을 선택합니다.
로컬 화면은 이 기기의 브라우저에서 열고 터미널에서 승인하세요.
ChatGPT 생성은 요청마다 요금제 사용량이나 크레딧을 씁니다.
사용량과 권한 관리 https://chatgpt.com/settings/usage
기존 HTML5 프로젝트는 해당 폴더에서 zuku chat으로 수정하세요.`;

function parse(args) {
  const [command = 'web', ...rest] = args;
  const flags = {
    status: [], login: ['reconsent'], logout: [], models: [], demo: ['out'],
    create: ['out', 'model', 'use-chatgpt-plan'], web: ['no-open', 'port', 'cert', 'key']
  };
  const invalid = () => reject('INVALID_INPUT', 'zuku aist --help에서 명령과 옵션을 확인해 주세요.');
  if (!Object.hasOwn(flags, command)) invalid();
  const options = Object.fromEntries([...flags[command], 'profile'].map(name => [name,
    { type: ['reconsent', 'use-chatgpt-plan', 'no-open'].includes(name) ? 'boolean' : 'string' }]));
  let parsed;
  try { parsed = parseArgs({ args: rest, strict: true, allowPositionals: true, options, tokens: true }); }
  catch { invalid(); }
  const { values, positionals, tokens } = parsed;
  if (tokens.filter(t => t.kind === 'option').length !== Object.keys(values).length) invalid();
  if (['login','logout'].includes(command)) {
    if (positionals.length !== 1 || positionals[0] !== 'chatgpt') invalid();
  } else if (command === 'create') {
    if (!values.out || !positionals.length) invalid();
  } else if (positionals.length) invalid();
  if (values.profile !== undefined && !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(values.profile)) invalid();
  if (values.port !== undefined && (!/^\d{1,5}$/.test(values.port) || Number(values.port) > 65535)) invalid();
  if (Boolean(values.cert) !== Boolean(values.key) || values.out === '' || values.key === '' || values.cert === '') invalid();
  return { command, options: values, profile: values.profile ?? 'default', prompt: positionals.join(' ') };
}

export async function runAist(args, { stdout = process.stdout, stderr = process.stderr, stdin = process.stdin,
  cwd = process.cwd(), signal, json = false, open = openBrowser } = {}) {
  const emit = (result, human) => stdout.write(json ? JSON.stringify({ success: true, data: result })+'\n' :
    (human ?? JSON.stringify(result, null, 2))+'\n');
  try {
    if (args.some(a => a === '--help' || a === '-h') || args[0] === 'help') { emit({ help }, help); return 0; }
    const { command, options, profile, prompt } = parse(args);
    signal?.throwIfAborted();
    if (command === 'status') emit(await provider.status({ profile }));
    if (command === 'models') emit(await provider.models({ profile, signal }));
    if (command === 'login') {
      stderr.write(privacy+'\n브라우저에서 Continue with ChatGPT를 선택해 주세요.\n');
      const login = await provider.login({ profile, open, signal, reconsent: options.reconsent === true });
      if (login.firstUse) stderr.write('ChatGPT 요금제를 연결했습니다. 사용량과 앱별 한도는 https://chatgpt.com/settings/usage 에서 확인하세요.\n');
      if (!login.planEnabled) stderr.write('게임을 생성하려면 zuku login chatgpt --profile ' + profile + ' --reconsent로 요금제 사용을 승인해 주세요.\n');
      emit(login);
    }
    if (command === 'logout') {
      const result = await provider.logout({ profile });
      emit(result, result.revoked ? 'ChatGPT 연결을 해제했습니다.' :
        '이 기기에서 로그아웃했습니다. OpenAI에서 연결 해제를 확인하지 못했습니다. https://chatgpt.com/settings/usage 에서 앱 접근 권한을 확인해 주세요.');
    }
    if (command === 'create' || command === 'demo') {
      if (command === 'create') stderr.write(privacy+'\n');
      const data = await produce({ demo: command === 'demo', outDir: resolve(cwd, options.out ?? 'aist-example'),
        model: options.model, profile, prompt, consent: options['use-chatgpt-plan'], signal });
      emit(data);
    }
    if (command === 'web') {
      if (!stdin.isTTY || !stderr.isTTY) reject('TTY_REQUIRED', '브라우저 연결을 승인할 수 있는 터미널에서 실행해 주세요.');
      const { startWeb } = await import('./server.mjs');
      const approve = async (code, stop) => {
        const terminal = createInterface({ input: stdin, output: stderr });
        try {
          return (await terminal.question('이 컴퓨터의 브라우저에 표시된 번호가 '+code+'인가요? 승인하려면 y를 입력하세요 [y/N] ', { signal: stop })).trim().toLowerCase() === 'y';
        } finally { terminal.close(); }
      };
      const local = await startWeb({ profile, cwd, approve, open, port: Number(options.port ?? 0),
        cert: options.cert, key: options.key, signal });
      stderr.write('ZUKU Aist · '+local.origin+'\n게임 저장 위치 '+JSON.stringify(cwd)+'\n종료 Ctrl+C\n');
      if (!options['no-open']) open(local.origin).catch(() => stderr.write('위 주소를 이 기기의 브라우저에서 열어 주세요.\n'));
      await local.done;
      emit({ status: 'stopped' }, '로컬 연결을 종료했습니다.');
    }
    return 0;
  } catch (e) {
    const error = report(e);
    stderr.write((json ? JSON.stringify({ success: false, error }) : error.message)+'\n');
    return error.code === 'CANCELLED' ? 130 : error.code === 'INVALID_INPUT' ? 2 : 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => controller.abort());
  process.exitCode = await runAist(process.argv.slice(2).filter(x => x !== '--json'),
    { signal: controller.signal, json: process.argv.includes('--json') });
}
