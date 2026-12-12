// SPDX-License-Identifier: Apache-2.0
const $ = id => document.getElementById(id);
let session, counter, user, busy = false;
const mobile = matchMedia('(max-width: 939px)');
function notice(message = '', error = false) {
  $('limit').hidden = true;
  $('notice').textContent = message;
  $('notice').dataset.error = String(error);
}
function controls() {
  $('pair').textContent = session ? '연결 해제' : 'CLI 연결';
  $('account').hidden = !session || Boolean(user?.offlineOnly);
  $('format').hidden = Boolean(user?.planEnabled);
  $('plan').hidden = !user?.planEnabled;
  $('account').textContent = user?.signedIn ? 'ChatGPT 설정' : 'ChatGPT 로그인';
  $('device').textContent = session ? '연결됨 · '+(user?.profile ?? '') : '이 컴퓨터';
  document.body.classList.toggle('paired', Boolean(session));
  for (const id of ['account','pair','demo','fill','send']) $(id).disabled = busy;
}
function reset() {
  session = user = undefined;
  $('play').removeAttribute('src');
  $('answer').hidden = true;
  $('welcome').hidden = false;
  stage(false);
  controls();
}
async function api(action, data = {}, keepalive = false) {
  if (!session) throw Error('먼저 CLI를 연결해 주세요.');
  const res = await fetch('/api/'+action, { method: 'POST', credentials: 'omit', redirect: 'error', keepalive,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+session, 'X-Aist-Counter': String(++counter) },
    body: JSON.stringify(data) });
  if (res.status === 401) { reset(); throw Error('연결 시간이 지났어요. CLI를 다시 연결해 주세요.'); }
  const result = await res.json();
  if (!res.ok && result.code === 'LIMIT') throw Object.assign(Error('ChatGPT 사용 한도에 도달했어요. 요금제와 앱별 한도를 확인해 주세요.'), {limit: true});
  if (!res.ok) throw Error(result.error || '다시 연결해 주세요.');
  return result;
}
const dialog = $('dialog');
function ask(title, detail, action, models) {
  $('title').textContent = title;
  $('detail').textContent = detail;
  $('selection').hidden = !models;
  $('models').replaceChildren(...(models ?? []).map(m => new Option(m.display_name, m.slug)));
  $('usage').hidden = !action;
  $('confirm').hidden = !action;
  $('confirm').dataset.provider = String(action === 'Continue with ChatGPT');
  $('cancel').hidden = action === '확인';
  $('confirm').textContent = action;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true }));
}
$('cancel').onclick = () => dialog.close();
$('confirm').onclick = () => dialog.close('ok');
async function pair() {
  if (session) return true;
  const controller = new AbortController();
  const closed = ask('터미널에서 연결을 승인해 주세요', '연결 번호를 확인하고 있어요.', '');
  const stop = () => controller.abort();
  dialog.addEventListener('close', stop);
  try {
    const res = await fetch('/api/pair', { method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: '{}', signal: controller.signal });
    if (res.status === 409) throw Error('다른 창에서 연결 중이에요. 해당 창에서 연결을 해제한 뒤 다시 시도해 주세요.');
    if (!res.ok) throw Error('터미널에서 CLI를 다시 시작해 주세요.');
    let buffer = '';
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += part;
      while (buffer.includes('\n')) {
        const end = buffer.indexOf('\n');
        const message = JSON.parse(buffer.slice(0,end));
        buffer = buffer.slice(end+1);
        if (message.code) $('detail').textContent = '연결 번호  '+message.code+'\n\n터미널의 번호와 같으면 y를 입력하세요. 이 창에서 15분 동안 게임을 만들고 이 컴퓨터에 저장할 수 있어요.';
        if (message.id) { session = message.id; counter = 0; }
      }
    }
  } finally {
    dialog.removeEventListener('close', stop);
    if (dialog.open) dialog.close();
    await closed;
  }
  if (!session) throw Error('연결을 취소했어요. 다시 시도할 수 있어요.');
  user = await api('status');
  notice('CLI에 연결했어요.');
  return true;
}
async function task(work) {
  if (busy) return;
  busy = true;
  controls();
  notice();
  try { await work(); }
  catch (error) {
    notice(error.name === 'AbortError' ? '요청을 취소했어요.' :
      error instanceof TypeError ? '터미널에서 로컬 연결을 확인해 주세요.' : error.message, true);
    if (error.limit) { $('limit').hidden = false; $('limit').focus(); }
  } finally {
    busy = false;
    $('send').hidden = false;
    $('stop').hidden = true;
    $('stop').disabled = false;
    controls();
  }
}
function progress(message) {
  notice(message);
  $('send').hidden = true;
  $('stop').hidden = false;
}
async function login() {
  if (user.offlineOnly) throw Error('ChatGPT 로그인은 macOS와 Linux에서 지원해요. 이 기기에서는 오프라인 예제를 열어 보세요.');
  const reconsent = user.signedIn && !user.planEnabled;
  if (!await ask(reconsent ? 'ChatGPT 요금제 사용 승인' : 'ChatGPT 로그인', user.privacy.split(' 접근 권한')[0], 'Continue with ChatGPT')) return false;
  progress('브라우저에서 ChatGPT 로그인을 마쳐 주세요.');
  const result = await api('login', { accept: true, reconsent });
  user = await api('status');
  controls();
  if (result.firstUse) await ask('ChatGPT 요금제를 연결했어요', '이제 게임을 만들 때 ChatGPT 요금제의 사용량이나 크레딧을 써요. ChatGPT 설정에서 앱별 사용량과 한도를 관리할 수 있어요.', '확인');
  notice(!user.planEnabled ? '게임 만들기를 다시 누르면 ChatGPT 요금제 사용을 승인할 수 있어요.' :
    result.firstUse ? 'ChatGPT 요금제를 연결했어요. ChatGPT 설정에서 사용량과 한도를 확인하세요.' : 'ChatGPT에 로그인했어요.');
  return user.planEnabled;
}
$('pair').onclick = () => task(async () => {
  if (!session) return pair();
  await api('disconnect');
  reset();
  notice('CLI 연결을 해제했어요.');
});
$('account').onclick = () => task(async () => {
  user = await api('status');
  if (!user.signedIn) return login();
  if (!await ask('ChatGPT 설정', '프로필 '+user.profile+' · 이 기기에서 로그아웃하면 다시 로그인해야 게임을 만들 수 있어요.', '로그아웃')) return;
  const r = await api('logout');
  user = await api('status');
  notice(r.revoked ? '로그아웃했어요.' : '이 기기에서 로그아웃했어요. OpenAI에서 연결 해제를 확인하지 못했어요. ChatGPT 설정에서 앱 접근 권한을 확인해 주세요.');
});
function tab(name) {
  for (const b of document.querySelectorAll('[data-pane]')) {
    const active = b.dataset.pane === name;
    b.setAttribute('aria-pressed',String(active));
    $(b.dataset.pane).hidden = !active;
  }
}
function stage(visible) {
  $('stage').hidden = !visible;
  $('show').hidden = visible;
  $('chat').inert = document.querySelector('header').inert = visible && mobile.matches;
  if (visible) $('close').focus();
  else if (!$('answer').hidden) $('show').focus();
}
mobile.onchange = () => stage(!$('stage').hidden);
for (const button of document.querySelectorAll('[data-pane]')) button.onclick = () => tab(button.dataset.pane);
$('show').onclick = () => stage(true);
$('close').onclick = () => stage(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !dialog.open && !$('stage').hidden) stage(false); });
async function build(demo) {
  const prompt = $('idea').value.trim();
  if (!demo && !prompt) { $('idea').focus(); return notice('게임 설명을 적어 주세요.'); }
  await pair();
  let result;
  if (demo) {
    progress('예제 게임을 만들고 조작을 확인하고 있어요.');
    result = await api('demo');
  } else {
    user = await api('status');
    if (!user.planEnabled && !await login()) return;
    progress('사용할 수 있는 모델을 확인하고 있어요.');
    const { models } = await api('models');
    if (!models.length) throw Error('이 계정에서 사용할 수 있는 모델을 확인해 주세요.');
    notice();
    if (!await ask('ChatGPT로 새 게임 만들기',
      '프로필 '+user.profile+'의 ChatGPT 사용량이나 크레딧을 1회 요청에 씁니다. 제작 규칙과 아래 설명을 OpenAI로 보내고 검사를 통과한 게임을 새 폴더에 저장합니다.\n\n'+prompt,
      '동의하고 만들기', models)) return;
    progress('게임을 만들고 입력과 실행 결과를 확인하고 있어요.');
    result = await api('create', { model: $('models').value, prompt, consent: true });
    if ($('idea').value.trim() === prompt) $('idea').value = '';
  }
  $('welcome').hidden = true;
  $('answer').hidden = false;
  $('userText').textContent = demo ? '별빛 수집가 예제 실행' : prompt;
  $('replyTitle').textContent = demo ? '오프라인 예제' : 'ZUKU Aist';
  $('reply').textContent = result.message;
  $('saved').textContent = '이 컴퓨터에 저장했어요 · '+result.folder+'/dist/game.zwf';
  $('source').textContent = 'src/main.zs\n\n'+result.code+'\n\nstage.json\n\n'+result.stage;
  $('check').textContent = ['ZGIS SDK '+result.sdk, result.checks.map(c => '✓ '+c).join('\n'),
    '가상 머신 '+result.ticks+'틱 실행', 'ZWF SHA-256\n'+result.sha256, result.model ?? '오프라인 예제',
    result.usage && '입력 '+(result.usage.input_tokens ?? '—')+' · 출력 '+(result.usage.output_tokens ?? '—')+' 토큰'].filter(Boolean).join('\n\n');
  $('play').src = result.preview;
  tab('play');
  stage(true);
  notice();
}
$('form').onsubmit = e => { e.preventDefault(); task(() => build(false)); };
$('idea').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('form').requestSubmit(); }
};
$('demo').onclick = () => task(() => build(true));
$('fill').onclick = () => {
  $('idea').value = '좌우 방향키나 화면 버튼으로 우주선을 움직여 운석을 피하는 게임을 만들어 주세요. 30초를 버티면 성공하고 부딪히면 다시 시작할 수 있게 해 주세요.';
  $('idea').focus();
};
$('stop').onclick = async () => {
  $('stop').disabled = true;
  try { await api('cancel'); } catch { notice('터미널의 연결을 확인해 주세요.', true); }
};
window.addEventListener('pagehide', () => { if (session) api('disconnect', {}, true).catch(() => {}); });
