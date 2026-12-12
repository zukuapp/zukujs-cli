# @zuku/zgis

ZGIS 게임을 만들고 시험하고 웹에 올리는 SDK예요. `zgis` 명령, 컴파일러, 서명 패키지 도구, Node.js VM, 웹 플레이어, 개발 서버를 함께 담고 있어요.

## 시작하기

Node.js 22.15 이상이 필요해요.

```sh
npm install -g ./zuku-zgis-<version>.tgz
zgis create my-game
cd my-game
zgis dev
```

`zgis dev`는 `http://127.0.0.1:5730/`에서 게임을 열고, 파일을 저장할 때마다 다시 빌드해요.

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `zgis create <dir>` | 새 프로젝트를 만들어요 (`--template stage-2d`, `blank`, `dodge-2d`) |
| `zgis dev` | 개발 서버를 열어요 |
| `zgis check` | 설정·Stage·Scene·소스를 검사해요 |
| `zgis test` | `tests/*.test.json` 틱 시험을 실행해요 |
| `zgis build` | 서명된 `dist/game.zwf`를 만들어요 |
| `zgis export` | HTTPS 정적 호스팅에 올릴 `dist/web/`을 만들어요 |
| `zgis run <package.zwf> [input ...]` | 틱을 실행해요 (`--ticks <n>`: 상태 슬롯 값을 이어 가며 n틱) |
| `zgis inspect <package.zwf>` | 매니페스트와 서명 확인 결과를 보여 줘요 |
| `zgis keygen` | 프로젝트 개발 키를 만들어요 |
| `zgis help [command]` | 명령과 옵션을 보여 줘요 (`--json`) |

## 라이브러리

`@zuku/zgis/compiler`, `@zuku/zgis/package`, `@zuku/zgis/world`, `@zuku/zgis/web`, `@zuku/zgis/node`에서 가져와 쓸 수 있어요. 타입 선언은 `types/`에 있어요.

---

# @zuku/zgis (English)

The SDK for building, testing and publishing ZGIS games on the web. It includes the `zgis` command, the compiler, signed package tools, the Node.js VM, the web player and the development server.

## Getting started

Node.js 22.15 or later is required.

```sh
npm install -g ./zuku-zgis-<version>.tgz
zgis create my-game
cd my-game
zgis dev
```

`zgis dev` opens the game at `http://127.0.0.1:5730/` and rebuilds on every save.

## Commands

| Command | What it does |
| --- | --- |
| `zgis create <dir>` | Creates a project (`--template stage-2d`, `blank` or `dodge-2d`) |
| `zgis dev` | Starts the development server |
| `zgis check` | Checks the config, stage, scene and source |
| `zgis test` | Runs the `tests/*.test.json` tick tests |
| `zgis build` | Builds a signed `dist/game.zwf` |
| `zgis export` | Exports `dist/web/` for HTTPS static hosting |
| `zgis run <package.zwf> [input ...]` | Runs ticks (`--ticks <n>`: n ticks with state slot values carried over) |
| `zgis inspect <package.zwf>` | Shows the manifest and the signature check |
| `zgis keygen` | Creates the project development key |
| `zgis help [command]` | Shows commands and options (`--json`) |

## Library

Import from `@zuku/zgis/compiler`, `@zuku/zgis/package`, `@zuku/zgis/world`, `@zuku/zgis/web` and `@zuku/zgis/node`. Type declarations are in `types/`.

## License

MIT
