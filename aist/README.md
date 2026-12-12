# ZUKU Aist 로컬 클라이언트

Node.js 22.15 이상과 이 폴더로 새 ZGIS 게임을 만듭니다. 계정 없이 예제를 실행하려면 빈 작업 폴더에서 다음 명령을 실행하세요.

```sh
zuku aist demo --out starlight
zuku aist web
```

소스만 내려받았다면 `zuku aist` 자리에 `node /경로/aist/index.mjs`를 쓰세요. 예를 들어 `node ./index.mjs demo --out starlight`를 실행합니다. 이 폴더에는 실행에 필요한 ZGIS SDK가 들어 있습니다.

## 브라우저에서 만들기

1. 게임을 저장할 폴더에서 `zuku aist web`을 실행하세요. 기본 브라우저가 열립니다. 다른 브라우저를 쓰려면 `--no-open`을 지정하고 터미널의 주소를 여세요.
2. **CLI 연결**을 선택하고 터미널과 브라우저에 같은 번호가 표시될 때만 터미널에서 `y`를 입력하세요. 연결은 15분 동안 유지됩니다. **연결 해제**나 Ctrl+C로 끝낼 수 있습니다.
3. **별빛 수집가 예제 실행**을 누르거나 게임 설명을 입력하세요. 예제는 인터넷 연결이나 로그인이 필요 없습니다. 좌우 방향키나 화면 버튼으로 받침대를 움직여 별을 세 개 받으세요.
4. 직접 생성하려면 **ChatGPT 로그인**에서 **Continue with ChatGPT**를 선택하세요. 브라우저에서 로그인하고 모델과 요청 내용을 확인한 뒤 이번 생성에 동의하세요.
5. **미리보기**에서 플레이하고 **코드**와 **검사**에서 소스와 패키지 해시를 확인하세요. 새 게임마다 별도 폴더에 저장합니다.

화면은 현재 컴퓨터의 127.0.0.1에서만 열립니다. 신뢰하는 기기별 TLS 인증서가 있으면 `zuku aist web --cert /경로/cert.pem --key /경로/key.pem`을 사용하세요. 인증서의 IP 주소는 127.0.0.1이어야 합니다. 개인 키는 소유자만 읽을 수 있게 보관하세요. 인증서 경고가 나오면 연결을 중단하고 신뢰 설정과 만료일을 확인하세요.

## 터미널에서 만들기

```sh
zuku login chatgpt
zuku aist status
zuku aist models
```

현재 계정의 목록에서 사용할 모델 ID를 골라 아래 명령의 MODEL_ID를 바꾸세요.

```sh
zuku aist create "방향키로 떨어지는 별을 받는 게임을 만들어 주세요" --model MODEL_ID --out star-game --use-chatgpt-plan
zuku logout chatgpt
```

기본 프로필은 `default`입니다. 별도 워크스페이스를 사용하려면 로그인, 웹, 생성과 로그아웃을 실행할 때 같은 `--profile 이름`을 지정하세요. 권한을 다시 확인하려면 `zuku login chatgpt --reconsent`를 실행하세요. 소스만 사용하는 경우 로그인과 로그아웃은 `node ./index.mjs login chatgpt`, `node ./index.mjs logout chatgpt`로 실행합니다.

## 사용량과 개인정보

ChatGPT 로그인은 macOS와 Linux의 사용자 소유 환경에서 지원합니다. [지원 계정과 사용 조건](https://developers.openai.com/siwc/quickstart)을 확인해 주세요. 게임을 만들면 승인한 설명과 제작 규칙을 이 기기에서 OpenAI로 보냅니다. 요청에 따라 ChatGPT 사용량이나 크레딧을 씁니다. 생성 중 중단하거나 검사에 실패해도 이미 처리한 요청에 사용량이 반영될 수 있습니다. 한도에 도달하면 생성을 멈춥니다. 다른 유료 결제 수단으로 자동 전환하지 않습니다.

계정과 기기 식별 정보 및 로그인 정보는 사용자 폴더의 `~/.zuku/siwc/`에 보관합니다. ZUKU 서버로 ChatGPT 토큰, 요청 내용, 게임을 보내지 않습니다. 로그인과 요금제 접근은 OpenAI에서 관리합니다. [ChatGPT 설정](https://chatgpt.com/settings/usage)에서 사용량과 앱 권한을 확인하거나 연결을 해제하세요. 웹의 CLI 연결 해제와 ChatGPT 로그아웃은 별개입니다. 로그아웃 시 로컬 토큰은 지우고 다음 로그인에 쓸 등록 정보는 남깁니다. 모든 프로필에서 로그아웃하고 앱 연결을 해제한 뒤 이 로컬 폴더를 삭제하면 저장한 등록 정보도 지울 수 있습니다.

## 결과물

| 파일 | 용도 |
| --- | --- |
| `src/main.zs` · `stage.json` | 게임 규칙과 화면 구성 |
| `play.txt` | 목표와 조작법 |
| `dist/game.zwf` · `dist/public.pem` | 서명한 게임과 검증용 공개 키 |
| `dist/aist.json` | SDK 판, 검사 내역, 입력 실행 횟수와 SHA-256 |
| `dist/web/` | 정적 웹 플레이어. HTTPS 또는 로컬 서버에서 실행 |

Aist 소스와 라이선스는 이 폴더의 [LICENSE](LICENSE), [NOTICE](NOTICE), [SDK 출처](pipeline/PROVENANCE.md)를 참고하세요. 이 폴더에서 `node --test`로 실제 계정 없이 검사할 수 있습니다.
