# Linux에서 ZUKU Studio 실행

ZUKU Studio의 Linux 창은 GTK3와 WebKitGTK 4.1을 사용합니다. 기존 CLI와 같은 AgentCore, 프로젝트 권한, 인증 상태를 사용하며, 설치된 관리용 Node로 공통 Studio 연결 프로세스를 시작합니다.

현재 소스의 Linux 실행 파일은 `studio/native/linux/build/zuku-studio`입니다. 일반 데스크톱 사용자로 실행하며 Node 22 이상, Linux 데스크톱 세션, GTK3·WebKitGTK 4.1 런타임이 필요합니다. 이번 x64 실행 파일의 시스템 요구는 glibc 2.34 이상이며, Node의 최소 시스템 요구와 별도로 충족해야 합니다. 설치본의 Linux 실행 파일은 `release/studio/linux/zuku-studio`이며, `release/runtime/bin/node` 하나로 CLI·Core·Studio를 실행합니다. 설치 표식과 공개 CLI 패키지를 같은 배포 폴더에서 확인합니다.

```sh
cd studio/native/linux
make
make check
./build/zuku-studio
```

개발 빌드에는 C11 컴파일러, `pkg-config`, GTK3·WebKitGTK 4.1·JavaScriptCoreGTK 4.1·GIO 개발 파일이 필요합니다. 다른 관리용 Node는 `make NODE_EXECUTABLE=/absolute/path/to/node`로 지정합니다. 개발 소스 실행은 `--managed-node /absolute/path/to/node`를 지원합니다. 설치된 전체 Studio는 외부 Node 지정을 거부합니다.

프로젝트 열기는 운영체제의 폴더 선택 창에서 직접 승인합니다. 선택한 경로는 네이티브 연결 프로세스를 거쳐 공통 코어에 전달됩니다. 화면에는 프로젝트 이름과 불투명한 프로젝트 식별자만 반환합니다. 사용자 홈 전체와 인증 설정 폴더를 프로젝트로 선택할 수 없습니다.

웹 연결과 제공자 인증은 별도 네이티브 승인 창에서 처리합니다. 웹 연결 창은 `https://ai.zuzunza.com`의 요청을 표시하고 기본 선택은 거절입니다. 비밀 입력에는 가려진 입력란을 사용합니다. 기기 인증과 공식 인증 URL은 네이티브 창의 안내를 확인하고 승인하거나 취소합니다. 검증된 공식 URL의 인증 페이지는 네이티브 버튼을 직접 눌렀을 때 열립니다. 실험적 인증에는 주황색 `(exp!)` 표시가 붙습니다.

게임 미리보기는 공통 코어가 등록한 고정 스냅샷을 별도 WebKit 화면에 표시합니다. 네이티브 연결 기능과 인증 창에 접근할 수 없고, 화면을 열기 전에 WebKit 차단 규칙을 적용하여 스냅샷 전용 로컬 주소의 경로 밖으로 이동하거나 다른 자원을 요청하지 못하도록 합니다. 저장소·파일 선택·권한 요청·새 창도 허용하지 않습니다.

네이티브 창은 설치 파일과 실행 파일의 소유권, 쓰기 권한, 실제 경로를 확인합니다. 신뢰하는 화면 파일만 제한된 목록으로 제공하고, 공통 프로토콜의 요청·이벤트 검증을 사용합니다. 구독을 해제하거나 창을 닫아도 진행 중인 공통 코어 작업은 계속됩니다. 브라우저 샌드박스를 활성화하며 관리자 사용자로 네이티브 화면을 시작하지 않습니다.

검증 기록은 [검증과 테스트](verification.md)에 있습니다.
