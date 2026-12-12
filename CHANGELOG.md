# 변경 이력

## 0.4.0 · 2026-12-12

- `zuku aist web`으로 로컬 창에서 새 ZGIS 게임을 생성하고 실행할 수 있습니다.
- macOS와 Linux에서 ChatGPT로 로그인하고 요청별로 모델과 사용량을 확인할 수 있습니다.
- `zuku studio`에서 aist.zuku.kr의 연결 요청을 승인할 수 있습니다.
- Linux와 macOS에서 Bash로 설치할 수 있습니다.

## v27.26102701 - 2026-10-27

- 문서: Studio 렌더러·macOS·Windows 검증 상태 설명을 소스에 맞게 고쳤습니다.
- 기존 누적 변경 사항(태그 `v0.3.0` 이후):
  - 승인된 ZUKU 로고와 한국어·영어 브랜드 안내를 문서에 적용했습니다.
  - 제공자 옵션과 네이티브 헤더 인증을 Core까지 전달합니다.
  - 구현된 제공자 기술자를 범위가 지정된 벤더 환경 변수 메타데이터와 함께 등록합니다.
  - Perplexity Sonar 경로를 문서화된 정식 경로로 바꿨습니다.
  - 제공자 카탈로그가 늘어나도 저장된 사용자 지정 제공자 ID를 유지합니다.
  - 고정된 정식 ZWF 강화 코드와 적합성 fixture를 동기화했습니다.
  - Core 플레이테스트에 네이티브 범위 브라우저 권한을 전달합니다.
  - npm 패키지 이름을 `@zuku/cli` 0.3.1로 정리하고, 기존 `@zukujs/cli` 설치 경로 호환을 유지합니다.

## v0.3.0 - 2026-10-04

- `zuku`와 `zukujs`가 하나의 Agent Core를 공유하는 통합 CLI, 제공자·모델·인증 명령, 네이티브 Studio(Linux GTK/WebKit, macOS AppKit/WKWebView, Windows WPF/WebView2)를 추가했습니다.
- Windows 자격 증명 저장소에 CurrentUser DPAPI와 사용자 SID ACL 보호를 적용했습니다.
- 네이티브 자산을 검토된 소스 커밋과 SHA-256에 묶었습니다.

## 2026-10-03

- `create`, `validate`, `package`(ZWF2/ZIP)를 구현했습니다.
- 인증된 초안 업로드(`upload`)와 엄격한 ZWF2/ZIP 사전 검사를 추가했습니다.
- 진단 명령과 `zuku-command/1` 명령 프로토콜을 추가했습니다.

## 2026-08-21

- `zuku-cli` 시제품 저장소를 만들었습니다.
