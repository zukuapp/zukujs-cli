# 검증과 테스트

## 로컬 검증

```sh
npm install
npm run lint
npm test
```

테스트는 로컬 fixture와 모의 서버를 사용하므로 계정이나 자격 증명 파일이 필요 없습니다.

## 검증 현황

| 범위 | 결과 | 환경 |
| --- | --- | --- |
| 전체 CLI 회귀 스냅샷(`731844f`, 2026-10-04) | 총 566개: 552 통과, 플랫폼 전용 14 건너뜀, 실패 0 | Node.js 22.23.2 |
| Windows 소스 경계·프로토콜 및 여섯 네이티브 배포 계획/패키징 | 33/33 통과, 실패·건너뜀 0 | Node.js 22.23.2, 합성 패키징 fixture |
| macOS 정적 소스 검사 / JavaScript codec 검사 | 25개 / 9개 그룹 통과 | 텍스트 검사·격리 VM, Swift 컴파일 없음 |
| 문법 검사 | 155개 모듈 통과 | Node.js 22.23.2 |
| 실제 Linux GTK/WebKit Studio GUI·공유 Core·프로젝트 선택·미리보기 | 통과, 일반 사용자 UID 65534, 샌드박스 유지 | 실제 GTK/WebKit, 네이티브 프롬프트만 합성 입력 |
| 실제 WebKit 미리보기 HTTP 경계 | 허용 요청 2건, 경계 밖 이미지 요청 7개 모두 0건 | 일반 사용자 UID 65534, 합성 HTTP fixture |
| GitHub CI 0.3.0 회귀 스냅샷(`17246de`) | 총 566개: 532 통과, 환경·플랫폼 전용 34 건너뜀, 실패 0; lint·smoke 통과 | [실제 Ubuntu, Node.js 22](https://github.com/zukuapp/zukujs-cli/actions/runs/37178999313) |
| 실제 Windows DPAPI·계정/provider 경계(`17246de`) | 총 16개: 15 통과, 비-Windows 대체 경로 1 건너뜀, 실패 0 | [실제 GitHub Windows](https://github.com/zukuapp/zukujs-cli/actions/runs/37178999313), Node.js 22.22.3 / PowerShell 5.1 |
| 네이티브 Linux/macOS 네 아키텍처(`5675ff1`) | 실제 컴파일·네이티브/stdio 자체 검사·npm payload 대조·동일 패키지 해시 통과 | [Linux x64/ARM64, macOS x64/ARM64](https://github.com/zukuapp/zukujs-cli/actions/runs/37176164457) |
| 실제 Windows x64 네이티브 shell(`17246de`) | 컴파일·프로토콜 160건·stdio 168건·Windows API 자체 검사·npm payload 대조·동일 패키지 해시 통과 | [실제 Windows](https://github.com/zukuapp/zukujs-cli/actions/runs/37178999236/job/111367569937), .NET 10/WPF 포함 자산 |
| 실제 백엔드 `upload`: ZIP·ZWF·프로젝트 디렉터리·WASM ZIP | 32개 검사 통과 | 격리된 실제 API |
| 실제 백엔드 기준 흐름(가입 → 업로드 → 초안) | 14개 검사 통과 | 격리된 실제 API |
| 실제 Windows/macOS GUI 흐름 | 기록 없음 | — |

- "격리된 실제 API"는 별도로 배포한 실제 백엔드 실행 파일, 일회용 데이터베이스, 그 환경에서 가입한 일반 사용자입니다.
- 확인 항목: 소유자 조회 성공, 게스트·익명 404/401, 초안 상태 유지, 공개 피드 비노출, 첫 공개·Thread 글 없음, 소유자 보관, 자격 증명 없는 `0600` 영수증.

## 네트워크 없이 확인하기

```sh
tmp=$(mktemp -d) && cd "$tmp"
zukujs create catch-game && cd catch-game
zukujs validate .
zukujs package . --format zwf
sha256sum dist/*.zwf
zukujs package . --format zwf --force    # 같은 입력이면 같은 바이트
sha256sum dist/*.zwf
zukujs validate dist/*.zwf
```

두 SHA-256 값이 같으면 재현 빌드 검사를 통과합니다.

## 운영 서비스 주의

`upload`를 운영 서비스에 실행하면 실제 초안과 공개 `/uploads/...` 파일이 생깁니다. 자동 테스트에 `upload`를 넣지 않습니다.

## Windows Studio 실행 조건

Windows 공식 자산은 .NET 10을 포함합니다. WebView2 Evergreen 런타임은 별도로 필요합니다. 상세 조건은 [Windows Studio 문서](studio-windows.md)에 있습니다.
