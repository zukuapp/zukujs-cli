# 이름 규칙과 마이그레이션

## 표기

| 대상 | 이름 |
| --- | --- |
| 통합 게임 개발 환경 | ZUKU (ZukuJS 생태계 포함) |
| 명령줄 도구 패키지 | `@zuku/cli` |
| 명령 | `zuku`, `zukujs` (같은 `index.mjs`) |
| 프레임워크 패키지·범위 | `zukujs`, `@zukujs/*` |

ZUKU와 ZukuJS는 같은 생태계이며 두 CLI 이름은 상태와 기능을 공유합니다. 서비스 도메인(`www.zuzunza.com`, `docs.zuzunza.com`), API 경로·ID, ZWF 이름(`ZWF2`, `.zwf`, `application/zwf`), 명령 프로토콜 `zuku-command/1`은 실제 계약이므로 바꾸지 않습니다.

## `zukujs` 명령과 프레임워크

`zukujs` 명령은 `@zuku/cli`가 제공하며, 프레임워크의 실행 파일 이름은 `next`입니다. 이 CLI는 설치된 `zukujs` 프레임워크의 `dev`·`build`·`start` 등 등록 명령으로 위임합니다. 두 패키지의 실행 파일을 구분해 실행할 때는 명시적인 패키지 실행 경로를 사용합니다.

## 이전 이름에서 옮기기

| 이전 | 현재 | 호환 |
| --- | --- | --- |
| 패키지 `zuku-cli` 0.1.0 | `@zuku/cli` 0.3.1 | — |
| 소스 패키지 이름 `@zukujs/cli` | `@zuku/cli` 0.3.1 | npm 범위만 정렬; 같은 진입점·Core·설정·인증·세션 사용 |
| 명령 `zukujs` / `zuku` | 두 이름 모두 지원 | 기존 스크립트와 상태를 공유하며 이름 변경 불필요 |
| `ZUKU_ACCESS_TOKEN` | `ZUKUJS_ACCESS_TOKEN` | 이전 이름을 명시적 별칭으로 계속 읽음(새 이름 우선) |
| `ZUKU_CREDENTIALS_FILE` | `ZUKUJS_CREDENTIALS_FILE` | 이전 이름을 명시적 별칭으로 계속 읽음(새 이름 우선) |
| `~/.config/zuku/credentials.json` | `~/.config/zukujs/credentials.json` | 이전 기본 경로는 자동으로 읽지 않음 |

네이티브 Studio는 새 설치의 `node_modules/@zuku/cli`를 먼저 확인합니다. 해당 경로가 없으면 기존 `node_modules/@zukujs/cli`를 같은 관리 런타임·버전·파일 신뢰 검사로 읽습니다. 새 경로가 있지만 잘못된 경우에는 이전 경로로 우회하지 않습니다.

이전 기본 파일을 쓰던 경우:

```sh
mkdir -p ~/.config/zukujs
mv ~/.config/zuku/credentials.json ~/.config/zukujs/credentials.json
chmod 600 ~/.config/zukujs/credentials.json
```

## 런타임 메타데이터

`version` 명령은 ZukuJS 런타임 정체성(이름 `ZukuJS`, 버전 `27.0.0`, 업스트림 `16.4.0-canary.58`, 명령 프로토콜 `zuku-command/1`)과 CLI 버전을 따로 보고합니다.
