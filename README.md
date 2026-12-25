<!-- BEGIN ZUKU OFFICIAL BRAND -->
<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://zuku.kr/">
    <picture>
      <source media="(prefers-color-scheme: dark)"
        srcset="docs/branding/zuku-logo-dark.png">
      <img src="docs/branding/zuku-logo-light.png"
        alt="ZUKU" width="320">
    </picture>
  </a>
</p>
<p align="center">ZUKU - 내가 불러 일으키는 새로운 창작.</p>
<!-- markdownlint-enable MD033 MD041 -->
<!-- END ZUKU OFFICIAL BRAND -->

<!-- markdownlint-disable MD013 MD033 -->
<p align="center">
  <a href="https://zuku.kr/w/updates"><img alt="ZUKU 엔진 Shizuku III" src="https://img.shields.io/badge/ZUKU-Shizuku%20III-00BCF2"></a>
  <img alt="CoreEngine XP" src="https://img.shields.io/badge/CoreEngine-XP-EC008C">
  <a href="CHANGELOG.md"><img alt="버전 v27.26102701" src="https://img.shields.io/badge/version-v27.26102701-FFD600"></a>
</p>
<p align="center">
  <a href="https://zuku.kr/">ZUKU</a> ·
  <a href="https://docs.zuzunza.com/">개발 문서</a> ·
  <a href="https://zuku.kr/w/updates">업데이트</a> ·
  <a href="https://github.com/zukuapp/.github/blob/main/docs/repository-map.md">저장소 지도</a>
</p>
<!-- markdownlint-enable MD013 MD033 -->

# @zuku/cli: ZUKU 통합 게임 개발 환경

## 개요

`@zuku/cli`는 ZUKU/ZukuJS 게임을 만들고 검증하는 로컬 AI 에이전트와 명령줄 도구입니다. `zuku`와 기존 `zukujs`는 같은 진입점, Agent Core, 제공자 설정, 인증과 세션을 공유합니다.

- 릴리스 버전: v27.26102701.
- npm 패키지 버전(`package.json` `version`): 0.3.1.
- 네이티브 Studio 자산(0.3.0)은 npm 패키지와 별도로 배포합니다.

GTK/WebKit, AppKit/WKWebView, WPF/WebView2 Studio와 로컬 Browser Adapter는 같은 Core에 연결합니다. 플랫폼별 검증 기록은 [검증과 테스트](docs/verification.md)에 있습니다.

## 요구 사항

- Node.js 22 이상(`package.json` `engines`).

## 설치

소스 체크아웃에서 설치합니다.

```sh
git clone https://github.com/zukuapp/zukujs-cli.git
cd zukujs-cli
npm install
npm link
zuku --help
zukujs --help
```

공개 설치 도구와 Studio 포함 설치는 [설치](docs/installation.md)에 있습니다.

## 사용법

```sh
zukujs create catch-game          # 플레이 가능한 캔버스 게임 프로젝트
cd catch-game
zukujs validate .                 # 로컬 검사
zukujs package . --format zwf     # dist/<name>-<version>.zwf
zukujs upload . --verify          # 업로드 후 초안 생성(공개하지 않음)
```

- `create`·`validate`·`package`는 네트워크를 쓰지 않으며 프로젝트 코드를 실행하지 않습니다.
- `upload`는 운영 서비스 `https://www.zuzunza.com/api/v1`에 실제로 업로드하고 초안을 만듭니다. 초안은 공개 목록에 나타나지 않습니다. 업로드된 `/uploads/...` 파일 URL은 공개 주소입니다.

### 게임 에이전트

`zuku agent "게임 설명"`은 게임 범위를 확인하고 필수 스킬, 빌드와 플레이테스트를 거칩니다.

- 공개 배포는 `agent --yolo` 또는 `deploy <path> --yolo`로 명시합니다.
- 서버는 계정별로 최근 6시간 동안 성공한 공개 배포를 3회로 제한합니다.
- 결과를 확인할 수 없는 게시 요청은 자동으로 다시 보내지 않습니다.

실행 조건과 복구 방법은 [게임 에이전트](docs/game-agent.md)에 있습니다.

설치된 Chromium은 `--browser` 옵션으로 지정합니다.

```sh
zuku agent "게임 설명" --browser /절대/경로/chrome
```

네이티브 CLI가 실행 파일을 해당 프로젝트에 승인합니다. 같은 Core가 재시작 후에도 승인된 파일을 확인하고 샌드박스 플레이테스트에 사용합니다. 기존 게임 유지보수는 실제 로드·렌더링·입력 검사를 수행합니다. 권한과 검증 범위는 [통합 CLI](docs/unified-cli.md)에 있습니다.

### 제공자와 웹 프레임워크

- 제공자와 모델은 `provider`, `model`, `auth` 명령으로 관리합니다.
- 비공식 Codex 인증은 명시적인 `--experimental`과 `(exp!)` 표시를 사용합니다.
- 웹 프레임워크 패키지 `zukujs`가 설치된 프로젝트에서는 `zukujs dev`, `build`, `start` 등 프레임워크 명령으로 위임합니다. 프레임워크는 프로젝트에 직접 설치합니다. 출력·설치 규칙은 [명령 참조](docs/commands.md#웹-프레임워크-명령)에 있습니다.

## 설정

### upload 인증

- 토큰 순서: `ZUKUJS_ACCESS_TOKEN` → `ZUKU_ACCESS_TOKEN`(이전 이름) → 자격 증명 파일(`ZUKUJS_CREDENTIALS_FILE` → `ZUKU_CREDENTIALS_FILE` → `~/.config/zukujs/credentials.json`).
- 이전 기본 경로 `~/.config/zuku/credentials.json`은 자동으로 읽지 않습니다.
- 자격 증명 파일은 현재 사용자 소유, 권한 `0600`, 링크 없음, `access_token` 키 하나만 허용합니다.
- 토큰을 명령 인수·프로젝트 파일·로그에 넣지 않습니다. 업로드 영수증(`.zukujs/receipts`, 권한 `0600`)에도 자격 증명을 저장하지 않습니다.

상세 규칙은 [인증과 서비스 엔드포인트](docs/authentication.md)에 있습니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [시작하기](docs/getting-started.md) | 요구 사항, 설치, 첫 프로젝트 |
| [명령 참조](docs/commands.md) | 명령·플래그, 응답 형식, 종료 코드 |
| [인증과 서비스 엔드포인트](docs/authentication.md) | 토큰 기밀성, 자격 증명, 호출 API |
| [프로젝트 작업 흐름](docs/project-workflow.md) | `zukujs.json`, 패키지 규칙, ZWF2, 초안 업로드, 영수증 |
| [이름 규칙과 마이그레이션](docs/naming.md) | `zuku-cli`/`zuku`/`ZUKU_*`에서 옮기기 |
| [검증과 테스트](docs/verification.md) | 로컬 검증, 통합 검증 현황 |
| [라이선스와 출처](docs/release-and-license.md) | 라이선스, 포함한 MIT 코드 |
| [통합 CLI와 Agent Core](docs/unified-cli.md) | 별칭, 공유 상태, 명령 전달, Core 호환성 |
| [게임 에이전트](docs/game-agent.md) | 게임 제작, 플레이테스트, YOLO 한도와 결과 불명 복구 |
| [제공자](docs/providers.md) / [모델](docs/models.md) / [인증](docs/provider-auth.md) | 제공자 어댑터, 모델 검색, 공식·실험 인증 |
| [게임 범위와 도구](docs/game-scope-and-tools.md) | 실행 시 적용하는 작업·경로·명령 경계 |
| [설치](docs/installation.md) / [Studio 배포](docs/studio-distribution.md) | SHA로 확인하는 설치와 플랫폼별 네이티브 자산 |

## 관련 도구

- ZWF: [`zukuapp/zwf`](https://github.com/zukuapp/zwf)(MIT). 이 CLI는 0.1.1 구현을 고지와 함께 포함합니다.
- API 안내: <https://docs.zuzunza.com/>
- 공개 문서 시작점: [ZUKU 개발자 허브](https://github.com/zukuapp/.github/blob/main/docs/README.md)

## 기여하기

1. 명령을 바꿀 때는 실제 입출력과 실패 조건을 먼저 정합니다.
2. 변경에 맞는 테스트를 추가합니다.
3. 검증·업로드 실패를 성공으로 보고하지 않습니다.
4. 변경 요청을 자동으로 재시도하지 않습니다.

## 변경 이력

[CHANGELOG.md](CHANGELOG.md)에 있습니다.
