// SPDX-License-Identifier: Apache-2.0
import { spawn } from 'node:child_process';
import { buildGame, checkDestination, demoText, instructions } from './pipeline/index.mjs';
import * as chatgpt from './provider/siwc.mjs';

export const privacy = 'OpenAI에서 인증하면 이 기기에 계정 식별 정보와 로그인 정보를 보관합니다. 게임을 만들 때 승인한 설명과 제작 규칙을 이 기기에서 OpenAI로 직접 보내며, ChatGPT 요금제 사용량이나 크레딧이 소진될 수 있습니다. ZUKU 서버로 로그인 정보나 요청을 보내지 않습니다. 로그아웃하면 저장된 토큰을 지우고 재연결용 등록 정보는 남깁니다. 접근 권한과 사용량 확인 https://chatgpt.com/settings/usage';
export function reject(code, message) { throw Object.assign(new Error(message), { code, expected: true }); }

export function report(error) {
  if (error?.name === 'AbortError') return { code: 'CANCELLED', message: '작업을 중단했습니다.' };
  if (error?.expected || error?.constructor?.name === 'LocalError' ||
      (/^(ZGIS_[A-Z_]+|INVALID_GAME_REPLY|INVALID_DESTINATION|INCOMPLETE_GAME|SDK_MISMATCH|EEXIST)$/.test(error?.code) && !error.syscall)) {
    return { code: error.code, message: error.message };
  }
  return { code: 'AIST_FAILED', message: '작업을 완료하지 못했습니다. 저장 폴더와 기기 설정을 확인해 주세요.' };
}

export async function openBrowser(url) {
  const [command, parameters] = process.platform === 'darwin' ? ['/usr/bin/open', [url]]
    : process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  await new Promise((ok, fail) => {
    const child = spawn(command, parameters, { stdio: 'ignore', windowsHide: true });
    child.once('error', fail);
    child.once('exit', code => code === 0 ? ok() : fail(new Error('Browser unavailable')));
  });
}

export async function produce({ demo = false, profile, prompt, model, consent, outDir, signal, preparePreview }, provider = chatgpt) {
  signal?.throwIfAborted();
  checkDestination(outDir);
  if (!demo) {
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) reject('PROMPT', '게임 설명을 1~4,000자로 작성해 주세요.');
    if (consent !== true) reject('CONSENT', '이번 요청에 ChatGPT 요금제를 사용하려면 --use-chatgpt-plan을 추가해 주세요.');
    if (!model || typeof model !== 'string') reject('MODEL', 'zuku aist models에서 모델을 확인한 뒤 --model로 선택해 주세요.');
  }
  const reply = demo ? { status: 'completed', text: demoText } :
    await provider.generate({ profile, input: prompt.trim(), instructions, model, consent, signal });
  signal?.throwIfAborted();
  const game = await buildGame({ route: 'new-zgis', status: reply.status, text: reply.text, outDir, signal, preparePreview, beforePublish: reply.beforePublish });
  return { ...game, provider: demo ? 'offline-example' : 'chatgpt', model: reply.model, usage: reply.usage };
}
