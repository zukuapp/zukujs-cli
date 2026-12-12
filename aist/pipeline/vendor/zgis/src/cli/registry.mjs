// The `zgis` command registry. `zgis help --json` prints this table, and
// public-surface.json lists the same commands and options (tests compare them).
export const TEMPLATES = Object.freeze(['stage-2d', 'blank', 'dodge-2d']);
export const DEFAULT_TEMPLATE = 'stage-2d';

export const GLOBAL_OPTIONS = Object.freeze([
  { name: '--json', summary: { ko: '결과를 JSON으로 출력합니다', en: 'Print the result as JSON' } },
  { name: '--cwd', value: '<dir>', summary: { ko: '이 폴더를 프로젝트 폴더로 씁니다', en: 'Use this folder as the project folder' } },
  { name: '--help', summary: { ko: '명령 도움말을 보여 줍니다', en: 'Show help for a command' } },
  { name: '--version', summary: { ko: 'SDK 판을 보여 줍니다', en: 'Show the SDK version' } },
]);

export const COMMANDS = Object.freeze([
  {
    name: 'create', args: ['<dir>'],
    options: [{ name: '--template', value: '<name>', choices: TEMPLATES, default: DEFAULT_TEMPLATE,
      summary: { ko: '시작 템플릿을 고릅니다', en: 'Choose the starter template' } }],
    summary: { ko: '새 게임 프로젝트를 만듭니다', en: 'Create a new game project' },
  },
  {
    name: 'dev', args: [],
    options: [
      { name: '--port', value: '<port>', summary: { ko: '개발 서버 포트를 정합니다', en: 'Set the development server port' } },
      { name: '--no-open', summary: { ko: '브라우저를 자동으로 열지 않습니다', en: 'Start without opening a browser' } },
    ],
    summary: { ko: '개발 서버를 열고 저장할 때마다 다시 빌드합니다', en: 'Start the development server and rebuild on save' },
  },
  {
    name: 'check', args: [],
    options: [{ name: '--watch', summary: { ko: '파일을 저장할 때마다 다시 검사합니다', en: 'Check again on every save' } }],
    summary: { ko: '설정·Stage·Scene·소스를 검사합니다', en: 'Check the config, stage, scene and source' },
  },
  {
    name: 'build', args: [],
    options: [{ name: '--out', value: '<dir>', default: 'dist', summary: { ko: '결과 폴더를 정합니다', en: 'Set the output folder' } }],
    summary: { ko: '서명된 ZGIS 패키지를 만듭니다', en: 'Build a signed ZGIS package' },
  },
  {
    name: 'export', args: [],
    options: [{ name: '--out', value: '<dir>', default: 'dist/web', summary: { ko: '결과 폴더를 정합니다', en: 'Set the output folder' } }],
    summary: { ko: '정적 웹 호스팅에 올릴 플레이어를 만듭니다', en: 'Export a web player for static hosting' },
  },
  {
    name: 'test', args: [], options: [],
    summary: { ko: 'tests 폴더의 틱 시험을 실행합니다', en: 'Run the tick tests in the tests folder' },
  },
  {
    name: 'run', args: ['<package.zwf>', '[input ...]'],
    options: [
      { name: '--key', value: '<public.pem>', summary: { ko: '서명을 확인할 공개 키를 정합니다', en: 'Set the public key that verifies the signature' } },
      { name: '--ticks', value: '<n>', default: '1', summary: { ko: '같은 입력으로 틱을 n번 실행하고 상태 슬롯 값을 이어 갑니다', en: 'Run n ticks with the same inputs and carry the state slot values over' } },
    ],
    summary: { ko: '패키지의 틱을 실행해 결과를 보여 줍니다', en: 'Run ticks of a package and print the result' },
  },
  {
    name: 'inspect', args: ['<package.zwf>'],
    options: [{ name: '--key', value: '<public.pem>', summary: { ko: '서명을 확인할 공개 키를 정합니다', en: 'Set the public key that verifies the signature' } }],
    summary: { ko: '패키지 매니페스트와 서명 확인 결과를 보여 줍니다', en: 'Show the package manifest and signature check' },
  },
  {
    name: 'keygen', args: [],
    options: [{ name: '--force', summary: { ko: '있는 개발 키를 새 키로 바꿉니다', en: 'Replace the existing development key' } }],
    summary: { ko: '프로젝트 개발 키를 만듭니다', en: 'Create the project development key' },
  },
  {
    name: 'help', args: ['[command]'], options: [],
    summary: { ko: '명령과 옵션을 보여 줍니다', en: 'Show commands and options' },
  },
]);

export const EXIT_CODES = Object.freeze({ success: 0, failure: 1, usage: 2, cancelled: 130 });

export function helpDocument() {
  return {
    schema: 'zgis-help/1',
    name: 'zgis',
    globalOptions: GLOBAL_OPTIONS,
    commands: COMMANDS.map((command) => ({
      ...command,
      usage: ['zgis', command.name, ...command.args].join(' '),
    })),
    exitCodes: EXIT_CODES,
  };
}
