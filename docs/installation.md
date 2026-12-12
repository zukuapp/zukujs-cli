# ZukuJS CLI 설치

짧은 명령 이름은 `zuku`입니다. `zukujs`도 같은 명령입니다.
두 별칭은 같은 CLI 실행 파일과 설정·로그인 상태를 공유합니다.

공개 설치 주소를 사용할 수 없으면 [시작하기](getting-started.md)의 소스 체크아웃 설치를 사용합니다.

## npm 설치

Node.js 22.15 이상이면 ZUKU의 공개 npm 저장소에서 설치할 수 있습니다. 다음 명령은 이번 설치에만 저장소 주소를 지정합니다.

```sh
npm install -g --registry=https://git.zuku.kr/cli/npm/ @zuku/cli@0.4.1
zuku aist web
```

## Linux와 macOS

curl 또는 wget으로 설치 도구를 받은 뒤 Bash에서 실행합니다.

```sh
curl -fsSL --proto '=https' --tlsv1.2 https://git.zuku.kr/cli/0.4.1/install.sh -o install-zukujs.sh && bash install-zukujs.sh
```

```sh
wget --https-only -O install-zukujs.sh https://git.zuku.kr/cli/0.4.1/install.sh && bash install-zukujs.sh
```

기본 설치 경로는 `~/.local/share/zukujs`, 실행 파일은
`~/.local/bin/zuku`와 `~/.local/bin/zukujs`입니다.
현재 터미널에서 실행 파일을 찾지 못하면:

```sh
export PATH="$HOME/.local/bin:$PATH"
zuku --version
```

새 터미널에서도 사용하려면 사용하는 셸의 PATH 설정에 이 디렉터리를
추가합니다.

## Windows PowerShell

Windows에서는 오프라인 예제와 기존 게임 도구를 사용할 수 있습니다. ChatGPT 로그인은 macOS와 Linux에서 지원합니다.

PowerShell의 `irm`(`Invoke-RestMethod`)으로 설치 도구를 실행합니다.

```powershell
& ([scriptblock]::Create((irm 'https://git.zuku.kr/cli/0.4.1/install.ps1')))
zuku --version
```

기본 설치 경로는 `%LOCALAPPDATA%\ZukuJS`, 실행 파일은 그 아래
`bin\zuku.cmd`와 `bin\zukujs.cmd`입니다. 설치 도구는 현재 PowerShell의 PATH에 이 `bin`
디렉터리를 추가합니다. 새 터미널에서도 사용하려면 Windows의 **사용자
환경 변수 → Path**에 `%LOCALAPPDATA%\ZukuJS\bin`을 추가합니다.
관리자 권한이나 PowerShell 프로필 수정은 필요하지 않습니다.

## 설치 옵션

| Bash | PowerShell | 설명 |
| --- | --- | --- |
| `--prefix /절대/경로` | `-Prefix 'C:\절대\경로'` | 사용자 소유 디렉터리에 설치하고 그 아래 `bin`에 실행 파일 생성 |
| `--no-node` | `-NoNode` | CLI만 포함하는 릴리스에서 기존 Node.js 22.15 이상과 npm 사용 |
| `--dry-run` | `-DryRun` | 다운로드·쓰기 없이 설치 계획 확인 |
| `--help` | `-Help` | 옵션 안내 |

공백이나 한글이 있는 경로는 따옴표로 감쌉니다.

```sh
bash install-zukujs.sh --prefix "$HOME/도구/ZukuJS CLI" --dry-run
export PATH="$HOME/도구/ZukuJS CLI/bin:$PATH"
```

```powershell
& ([scriptblock]::Create((irm 'https://git.zuku.kr/cli/0.4.1/install.ps1'))) -Prefix "$env:LOCALAPPDATA\도구\ZukuJS CLI" -DryRun
```

Linux/macOS x64·arm64와 Windows x64·arm64를 대상으로 합니다.
Studio를 포함하는 릴리스는 CLI·공유 Agent Core·Studio가 공식 Node.js
22.22.3 런타임 하나를 함께 사용하도록 사용자 설치 디렉터리에 설치합니다.
이 릴리스에서 `--no-node` 또는 `-NoNode`를 지정하면 설치 전에 오류를 표시합니다.
CLI만 포함하는 이전 릴리스는 기존 Node.js 22.15 이상과 npm을 사용하며,
없으면 고정된 공식 런타임을 함께 설치합니다.
Linux에서 공식 Node.js 바이너리를 실행할 수 있는 시스템 환경이 필요합니다.

## 다운로드와 재설치

설치 도구는 공개 사이트의 고정 버전 CLI 아카이브와 공식 Node.js
아카이브를 HTTPS로 받습니다. Studio를 포함하는 릴리스는 해당 플랫폼의
검증된 네이티브 파일도 [공식 GitHub 릴리스](https://github.com/zukuapp/zukujs-cli/releases)에서
받습니다. 각 아카이브의 SHA-256을 고정된 릴리스 값과 비교한 뒤 설치합니다.
Studio는 설치된 CLI와 공통 소스·프로토콜 버전도 맞아야 합니다.
검증된 플랫폼 파일이 없는 경우 설치 전에 오류를 표시합니다.
CLI 의존성은 아카이브에 포함되며 npm 설치는 오프라인으로 수행합니다.
게임 테스트용 브라우저 실행 파일은 이 의존성 번들과 별개입니다.

같은 설치 명령을 다시 실행하면 같은 설치 경로에 재설치합니다.
다운로드 검증이나 설치 확인이 실패하면 이전 설치와 두 별칭을 함께
보존하거나 복원합니다. 설치 경로에 다른 프로그램의 `zuku` 또는 `zukujs`
실행 파일이 있으면 덮어쓰지 않으므로 별도
`--prefix` 또는 `-Prefix`를 지정합니다.

## 설치 확인

```sh
zuku --version
zuku create my-game
zukujs validate my-game
```

Studio가 포함된 릴리스에서는 다음 명령으로 실행합니다.

```sh
zuku studio
# zukujs studio도 같은 Studio와 Agent Core를 사용합니다.
```

Linux Studio에는 그래픽 데스크톱과 GTK 3·WebKitGTK 4.1 시스템 라이브러리가
필요합니다. 이 라이브러리는 시스템 패키지 관리자로 미리 설치합니다.
브라우저 연결은 같은 로컬 Agent Core를 사용하며, 실제 프로젝트 접근은
네이티브 화면에서 승인해야 합니다.
