# Firebase 인증과 동기화

## 상태와 작업 기록

- **설계 의도:** 로그인하지 않아도 IndexedDB에서 학습하며, 명시적으로 동의한 경우에만 개인 학습 데이터를 Firebase에 보관한다. 기존 Drive 경로와 로컬 원본은 그대로 둔다.
- **구현:** Firebase Auth LOCAL 세션 복원과 Google 팝업 로그인, 계정별 동의, Firestore 업로드·다운로드, 온라인 복귀 및 주기적 재시도, 클라우드 데이터 삭제와 연결 해제를 추가했다. Firebase One Tap은 구현하지 않았다. 브라우저 정책이나 세션 상태에 따라 다시 로그인해야 할 수 있다.
- **계정 화면:** Firebase가 설정된 경우 Google 로그인은 Firebase 계정에만 사용한다. 동의 후 동기화하며 기존 Drive 로그인·동기화는 별도 선택식 수동 도구로 남긴다. 이 도구를 열기 전에는 기존 Google 로그인이나 Drive 권한을 자동 요청하지 않고, Drive 동기화는 수동으로 실행한다. 동의는 이 기기에서 보관하므로 다른 기기의 최초 연결에는 별도 동의가 필요하다.
- **이전과 병합:** 기존 스냅샷을 별도 백업한 후 사용자 식별자를 확인하고 청크를 업로드해 SHA-256·크기·내용을 서버에서 재검증한다. 이후 변경은 개별 연산의 불변 이벤트로 기록한다. 기준선은 최대 100 MiB이며 초과 시 오류를 표시하고 원본을 보존한다.
- **결정과 트레이드오프:** 이벤트 ID와 부모 관계로 중복과 인과 관계를 검사하고 독립 학습 횟수는 합산한다. 삭제도 이력에 남긴다. 설정·메모·계획 등 자동 병합이 안전하지 않은 동시 변경, 여러 기준선, 손상된 이력은 덮어쓰지 않고 충돌 또는 오류로 중단한다. 충돌 해결 UI는 아직 없으며 원격 이력을 임의로 삭제하거나 승자를 선택하지 않는다.
- **검증:** 단위 테스트와 Firestore 에뮬레이터에서 소유자 규칙, 동의, 삭제, 재시도 및 두 모의 IndexedDB 저장소의 오프라인 변경을 확인했다. 설정 없는 로컬 앱의 학습과 새로고침도 확인했다.
- **운영 현황:** `wordpocket-e5c0e` 프로젝트의 기본 Firestore Standard 데이터베이스는 서울 `asia-northeast3`에 있으며 규칙을 배포했다. Pages에서 Firebase 로그인 화면을 확인했다.
- **지역 변경 이력:** CLI가 처음 자동 생성한 `nam5` 데이터베이스는 최상위 컬렉션이 없는 것을 확인하고 사용자 승인에 따라 삭제한 뒤 서울에 새로 생성하고 규칙을 재배포했다. 이는 기존 데이터베이스의 지역 변경이나 데이터 이전이 아니다.
- **미검증:** Google 실계정 동기화, 실제 PC·모바일 다중 기기 및 운영 보안 검토는 수행하지 않았다. 에뮬레이터 성공은 실제 기기 검증을 대신하지 않는다.
- **의존성 주의:** `npm audit --omit=dev`는 Firebase의 Node용 gRPC 의존성과 기존 Zod에 high 등급 경고를 보고한다. 자동 강제 업데이트는 주요 버전 변경을 수반하므로 적용하지 않았다. 운영 활성화 전 영향과 대응을 별도 검토한다.

Firebase는 `VITE_FIREBASE_SYNC_ENABLED=true`와 아래 네 설정값이 모두 있을 때만 활성화된다. 기본값은 꺼짐이며 설정이 없으면 기존 앱과 Drive 경로가 유지된다. 운영 활성화 전 별도 테스트 프로젝트와 실제 기기로 아래 검증을 수행한다.

## 사용자가 할 설정

1. [Firebase 콘솔](https://console.firebase.google.com/)에서 프로젝트와 웹 앱을 만들고 해당 웹 앱의 설정을 확인한다.
2. Authentication에서 Google 제공업체를 활성화하고 필요한 지원 이메일 및 OAuth 동의 화면을 설정한다. 테스트 상태인 OAuth 앱은 사용할 계정을 테스트 사용자에 추가한다.
3. Authentication의 승인된 도메인에 `devthemouse-coder.github.io`를 추가한다. 로컬 시험에 필요한 도메인도 별도로 확인한다.
4. Cloud Firestore Standard 데이터베이스를 만들고 보관 지역과 요금제를 선택한다. 지역 변경은 제한될 수 있으므로 사전에 확인한다. 공개 테스트 규칙으로 운영하지 않는다.
5. 이 저장소의 `firestore.rules`를 검토하고 **정확한 프로젝트를 명시해** 배포한다. 예: `npx firebase-tools deploy --only firestore:rules --project PROJECT_ID`. 관리자 SDK는 규칙을 우회하므로 관리 권한도 제한한다.
6. GitHub 저장소의 Settings → Secrets and variables → Actions → Variables에 다음 공개 웹 앱 설정을 넣는다. 로컬 빌드는 `.env.local`을 사용할 수 있다.

| Actions 변수 | Firebase 웹 앱 설정 |
| --- | --- |
| `VITE_FIREBASE_SYNC_ENABLED` | `true`로 명시해야 활성화 |
| `VITE_FIREBASE_API_KEY` | `apiKey` |
| `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` |
| `VITE_FIREBASE_PROJECT_ID` | `projectId` |
| `VITE_FIREBASE_APP_ID` | `appId` |

이 값은 클라이언트에 공개되는 설정이며 접근 권한은 Auth와 Security Rules로 제한한다. 서비스 계정 키, OAuth Client Secret, Refresh Token을 저장소, Actions 변수, 프런트엔드 또는 백업에 넣지 않는다. 기존 Drive 기능에는 별도의 `VITE_GOOGLE_CLIENT_ID`가 필요하다.

7. 별도 테스트 프로젝트에서 규칙 배포 및 실제 계정·다중 기기 시험을 통과한 후 운영 활성화 여부를 결정한다. GitHub Pages는 빌드 시 변수값을 포함하므로 변경 후 새 배포가 필요하다. 저장소 소유자는 개인정보 안내와 운영 정책도 확인한다.

로그인 오류에 인증 코드가 표시되면 코드에 따라 팝업 허용, 승인 도메인, Google 공급자 활성화, 웹 앱 설정과 API 키 제한을 확인한다. `auth/popup-blocked`는 브라우저의 팝업 허용이 필요하며 `auth/operation-not-allowed`는 Firebase Authentication의 Sign-in method에서 Google을 활성화하고 지원 이메일을 선택해 저장해야 한다. 오류 코드나 브라우저 환경에 따라 원인이 다를 수 있다.

## 데이터와 동기화

로컬 학습 데이터는 IndexedDB에 남는다. Firebase 동의는 계정별로 이 기기에 저장하며 로그인 자체는 학습 데이터 전송에 대한 동의가 아니다. Firebase 모드의 변경은 상태와 이벤트를 하나의 IndexedDB 트랜잭션으로 저장하고 이후 전송한다. 네트워크 오류 시 로컬 큐를 보존한다. 선택한 Firebase 계정의 로컬 캐시는 오프라인에서도 복원되지만 최초 연결 및 다른 기기의 데이터를 가져오려면 온라인 인증이 필요하다.

최초 연결 시 로컬 기록 또는 기존 Google 계정 기록을 선택한다. Google 계정 기록은 Google 식별자가 Firebase 계정과 일치해야 한다. 이미 클라우드 기준선이 있으면 그 기록을 별도의 Firebase 로컬 상태로 가져오며 기존 로컬 기록과 자동으로 섞지 않는다. 이전 원본과 백업은 삭제하지 않는다. 이전 중 다른 탭에서 원본을 수정하면 이전된 기준선에 그 수정이 포함되지 않을 수 있으므로 첫 이전 동안 다른 탭을 닫고 원본 백업을 보관한다.

`users/{uid}` 제어 문서의 활성 상태와 세대를 사용하고 `events/{id}`, `chunks/{id}`에 불변 문서를 저장한다. 이벤트에는 무작위 ID·기기 ID·부모가 있으며 ID 합집합과 로컬 적용 헤드로 병합한다. 이 방식은 기기별 연속 순번을 사용하지 않는다. 중복 ID의 다른 내용, 누락 부모, 순환, 불일치 기준선은 거부한다. 안전한 카운터 증가를 합산하고 호환되지 않는 동시 변경은 양쪽 원본을 남긴다. 기록은 자동 압축하거나 삭제하지 않는다.

동기화할 때 전체 이벤트 목록과 기준선 청크를 페이지 단위로 다시 읽는다. 이벤트와 기준선이 커질수록 대기 시간과 Firestore 읽기 비용이 증가한다. 대용량 연산은 문서 크기 제한 때문에 오류가 날 수 있다. Firestore 영속 캐시는 사용하지 않으며 IndexedDB가 로컬 내구성 원본이다. 여러 탭이 같은 Firebase 이력을 동시에 수정하면 리비전 충돌이 발생할 수 있고, 모드 변경을 감지한 탭은 편집을 중단한다. 구버전 탭과 동시에 진행 중인 쓰기의 완전한 동기화는 보장하지 않는다.

## 보안, 보관과 삭제

`firestore.rules`는 인증 UID가 경로 UID와 같은 사용자에게만 접근을 허용한다. 활성 세대에만 이벤트·청크 생성을 허용하고 기존 문서의 변경은 거부한다. 내용의 의미와 인과 관계는 클라이언트가 추가 검증한다. 암호화된 종단 간 동기화는 구현하지 않았다. 공용 기기에서는 로컬 데이터도 다른 사용자가 볼 수 있다.

동기화 해제와 계정 연결 해제는 클라우드 데이터를 삭제하지 않는다. 클라우드 삭제는 먼저 로컬 동의를 끄고 서버 세대를 비활성화한 뒤 이벤트와 청크를 삭제한다. 삭제가 실패하거나 중단되면 데이터가 남을 수 있으므로 다시 시도해야 한다. 이전 기기의 재업로드를 막기 위해 UID 경로에 비활성 제어 문서가 남으며, 이는 학습 데이터가 아니다. 로컬 원본과 백업은 삭제하지 않는다. 동기화 해제는 다른 기기의 동의까지 자동 철회하지 않는다. Firebase Authentication의 계정 자체 삭제는 제공하지 않는다.

Firestore 데이터는 사용자가 삭제할 때까지 보관된다. 관리형 백업이나 PITR을 별도로 활성화했다면 삭제 후에도 해당 보관 기간 동안 사본이 남을 수 있다. 운영자가 보존 기간과 별도 비용을 확인해야 한다. 현재 로컬 JSON 내보내기·복원은 계속 사용할 수 있고 복원은 로컬 모드에서 수행한다. Drive 이력 내보내기는 기존 방식으로 유지한다.

Firestore 읽기·쓰기·삭제·저장 및 네트워크 비용은 사용량과 지역에 따라 발생한다. 서울 `asia-northeast3`의 단가는 이전 `nam5`와 다를 수 있으므로 비용을 계산할 때 서울 지역을 선택한다. 현재 기본 데이터베이스는 무료 할당 대상이지만 한도 초과 및 백업·PITR 등에는 요금이 적용될 수 있다. 특히 전체 이력 재조회, 초기 청크 전송, 백업과 PITR 비용을 고려해 예산과 알림을 설정한다. 무료 할당량과 요금은 변경될 수 있으므로 [Firebase 요금표](https://firebase.google.com/pricing)와 [Firestore 요금](https://cloud.google.com/firestore/pricing)을 확인한다.

## 출시 전 검증

`npm test`, `npm run test:rules`, `npm run test:firebase`, `npm run build`로 로컬 검증한다. 에뮬레이터 명령에는 Java와 Firebase CLI가 필요하다. 실계정과 별도 기기에서 최초 연결, 새로고침과 재접속, 동의 거부·해제, 계정 전환, 오프라인 학습 후 복귀, 양방향 학습, 동시 충돌, 원본 보존, 삭제 중단·재시도, 백업과 복원을 직접 확인한다. 실제 프로젝트의 규칙, 인증 허용 도메인, 비용 및 데이터 삭제 정책을 확인하기 전에는 운영 기능을 켜지 않는다.

공식 문서: [Auth 지속성](https://firebase.google.com/docs/auth/web/auth-state-persistence), [Google 로그인](https://firebase.google.com/docs/auth/web/google-signin), [Firestore 규칙](https://firebase.google.com/docs/firestore/security/get-started), [Firestore 비용](https://cloud.google.com/firestore/pricing).
