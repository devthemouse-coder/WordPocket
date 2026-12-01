# Firebase 인증·다중 기기 동기화 검토

상태: **설계안, 미구현**. 검토일: 2026-12-01. 현재 앱은 Firebase SDK, Firestore, Security Rules 또는 마이그레이션을 포함하지 않습니다. 사용자 기록을 Firebase로 전송하는 것은 기존 기기 내 저장 원칙을 변경하므로 해당 원칙의 변경과 설계 검토 없이 구현하거나 활성화하지 않습니다.

## 현재 구조와 한계

`storage.ts`의 IndexedDB `app/state`는 로컬 모드, `app/account:<Google sub>`는 계정별 불변 스냅샷 이벤트, `app/accountProfile`은 표시용 프로필입니다. `accountMode.ts`는 마지막 모드를 기억하고, `googleAuth.ts`는 GIS ID 토큰 검증과 메모리 전용 Drive 단기 토큰을 관리합니다. `syncService.ts`는 Drive `appDataFolder`의 이벤트 ID별 파일을 합집합으로 보존합니다. 공통 조상이 있는 두 분기의 안전한 변경만 3방향 병합하며, 안전하지 않은 충돌에는 수동 해결 UI가 없습니다. 스냅샷만으로 개별 동작·삭제 의도를 항상 복원할 수 없고, 모든 이벤트를 읽으므로 이력이 커질수록 비용과 지연이 증가합니다.

로컬 프로필은 인증 증명이 아닙니다. Drive 토큰은 새로고침으로 사라지고 GIS 토큰 요청에 사용자 동작이 필요할 수 있습니다. 로컬 모드와 계정 모드는 분리되어 있으며 기존 계정이 비어 있을 때만 로컬 스냅샷을 최초 복사합니다. 이 원칙을 무단 병합으로 바꾸지 않습니다.

## 제안과 트레이드오프

- 기존 Vue/Vite와 GitHub Pages, 학습용 IndexedDB를 유지하고, 별도 자체 서버 대신 Firebase Authentication과 Firestore Standard를 사용합니다. Firebase는 외부 관리형 서비스이며 학습 정보가 기기 밖에 저장됩니다. 사용 전 전송 범위·개인정보처리방침·삭제와 복구 방법을 명확히 안내해야 합니다.
- Firebase Auth Google 로그인과 `browserLocalPersistence`를 이용해 동일 origin에서 Firebase 세션을 복원합니다. `onAuthStateChanged` 또는 `authStateReady()` 이후 화면과 계정별 저장소를 결정하고, 세션 복구 중 기존 학습 캐시는 보호합니다. 기기 최초 연결, 저장소 차단·삭제, 계정 비활성화, 세션 취소 등의 경우 재로그인이 필요할 수 있습니다. Google 브라우저 세션이나 로컬 프로필만을 Firebase 인증으로 취급하지 않습니다.
- Firebase SDK는 장기 Firebase 세션과 갱신을 관리합니다. 이는 기존의 **Google Drive OAuth 토큰**과 별개이며 Drive 권한을 자동 갱신하지 않습니다. 인증 SDK의 영속 자격 증명은 공용 기기나 XSS에 노출될 수 있으므로 명시적 로그아웃, 콘텐츠 보안과 의존성 관리가 중요합니다. 앱에서 토큰을 별도 저장하거나 기록하지 않습니다.
- 최초 로그인은 Google provider 팝업을 후보로 합니다. Google One Tap의 ID credential을 Firebase `signInWithCredential`로 교환하는 방식은 선택적으로 검토하며 사용자 동의·FedCM 제한과 명시적 로그아웃 후 자동 로그인 금지를 지켜야 합니다. 자동 로그인을 보장하지 않습니다.
- 모바일에서 redirect가 유용할 수 있지만 현재 `github.io`와 Firebase `authDomain` 간 서드파티 저장소 차단에 취약합니다. 정적 GitHub Pages에서는 투명 역방향 프록시를 가정할 수 없습니다. [공식 대안](https://firebase.google.com/docs/auth/web/redirect-best-practices)인 팝업 또는 독립적인 Google 로그인 후 credential 교환을 실제 브라우저에서 검증하고 선택합니다. redirect가 된다고 가정하지 않습니다.
- 장점은 Firebase 세션 자동 복원과 UID별 동기화 규칙입니다. 단점은 외부 데이터 처리·서비스 의존·운영 비용·보안 규칙 관리와 데이터 이전 위험입니다. Drive 코드는 삭제하지 않고 전환이 검증될 때까지 유지합니다. JSON 백업·복원은 계속 독립적으로 제공하며 Drive 수동 백업의 별도 권한·사용성은 후속 결정입니다.

## 데이터와 동기화 설계

기존 앱 상태의 설정, 단어 기록, 계획, 학습 날짜, 개인 단어를 모두 보존합니다. 통계·연속 학습은 가능한 한 중복 집계하지 않고 기록에서 계산합니다. 목적별 단어장과 이어하기 위치는 현재 상태에서 표현되는 부분만 이전하며, 없는 데이터는 새로 설계·버전 관리합니다.

1. IndexedDB에 사용자 UID별 로컬 상태와 **내구성 있는 미전송 작업 큐**를 별도로 두고, 상태와 이벤트를 하나의 트랜잭션으로 기록합니다. 로컬 모드는 이 큐에 넣지 않습니다. 학습은 네트워크와 무관하게 즉시 진행합니다.
2. 새 형식의 각 변경에는 버전, UUID 이벤트 ID, 기기 ID, 기기별 단조 증가 순번, 변경 대상, 동작과 필요 시 부모·논리 시각을 둡니다. 삭제는 삭제 이벤트/묘비로 표현하고 확인 전에는 정리하지 않습니다. 시계만으로 인과관계를 판단하지 않습니다.
3. 예시 경로는 `users/{uid}/devices/{deviceId}`와 그 아래 `events/{sequence}`입니다. 사용자당 기기 목록과 각 기기의 서버 승인된 연속 순번을 온라인 트랜잭션으로 확인하고, 이벤트 생성과 순번 갱신을 원자적으로 처리합니다. Firestore 트랜잭션은 오프라인에서 실패하므로 큐는 그대로 유지하고 온라인 복귀 시 백오프하여 재시도합니다. 충돌·계정 변경·저장 실패는 숨기지 않습니다.
4. 각 기기별 마지막으로 **연속 적용된** 순번을 IndexedDB에 저장하고 다음 순번부터 페이지 단위로 읽습니다. 서버가 승인한 기기 목록을 재접속할 때 재조회하여 새 기기를 발견합니다. 누락 순번이 있으면 체크포인트를 진행하지 않고 복구합니다. 동시에 열린 탭의 순번 할당·전송을 원자적으로 조정하고, 같은 기기 ID가 복제되어 충돌하면 중단하고 복구합니다. 단일 타임스탬프 커서나 최종 스냅샷 덮어쓰기는 사용하지 않습니다.
5. 동일 이벤트 ID는 한 번만 적용하고 같은 ID의 다른 내용은 오류로 보존합니다. 계수는 고유 학습 동작을 합산하며 학습 날짜는 집합으로 처리합니다. 같은 단어의 숙련도·복습 상태, 설정, 메모, 개인 단어의 동시 변경은 인과관계로 순서를 정할 수 있으면 적용하고, 진정한 동시 충돌은 원본을 유지하며 사용자에게 해결을 요청합니다. 계획의 배정·완료·재학습은 중복 없는 규칙과 `src/study.test.ts` 회귀 테스트를 먼저 확정합니다.
6. Firestore의 같은 문서에 대한 오프라인 쓰기는 마지막 쓰기가 이기므로 이벤트를 공유 문서에 덮어쓰지 않습니다. Firestore 웹 영속 캐시는 기본적으로 꺼져 있습니다. 초기 설계는 기존 IndexedDB를 단일 내구성 원본으로 사용하며 추가 Firestore 영속 캐시는 필요성과 공용 기기 개인정보를 검토한 뒤 결정합니다.
7. 연결이 끊기거나 인증이 만료되어도 큐와 계정별 학습 기록을 삭제하지 않습니다. 다른 계정 로그인 시 UID별 큐를 분리하고 이전 계정의 미전송 변경을 새 계정에 보내지 않습니다. 백업을 먼저 권장하고 복구 가능한 충돌 해결 UI를 설계합니다.

이 구조는 제안이며 시퀀스 경합, 대용량 초기화, 중복 및 묘비 보관 기간은 구현 전에 프로토타입과 다중 기기 테스트가 필요합니다. Firestore 문서 한 개는 최대 1 MiB이므로 기존 전체 스냅샷을 무조건 한 문서에 넣지 않고 크기 검사와 청크·무결성 검증이 필요합니다. 보관·압축 정책은 모든 기기의 적용 확인과 복구 가능성을 검증하기 전 원본을 삭제하지 않습니다.

## 보안 규칙

다음은 소유권 경계를 설명하는 **미배포 예시**입니다. 운영 규칙에는 이벤트 형식·크기·순번과 원자적 갱신 검증을 더하고 Firebase Emulator의 허용·거부 테스트 및 별도 보안 검토가 필요합니다. 클라이언트가 보내는 UID 필드가 아니라 인증된 `request.auth.uid`를 경로의 UID와 비교합니다.

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function owner(uid) {
      return request.auth != null && request.auth.uid == uid;
    }
    match /users/{uid} {
      allow read: if owner(uid);
      allow create, update: if owner(uid);
      match /devices/{deviceId} {
        allow read: if owner(uid);
        allow create, update: if owner(uid);
        match /events/{sequence} {
          allow read, create: if owner(uid);
          allow update, delete: if false;
        }
      }
    }
  }
}
```

그 외 경로는 거부합니다. 이 예시는 소유자 자신의 악의적·잘못된 이벤트 생성이나 기기 순번 위조를 방지하지 못합니다. Rules는 쿼리 필터가 아니며 관리자 SDK는 이를 우회하므로 관리 권한과 배포도 별도로 제한해야 합니다. 규칙 변경 전 교차 UID 읽기·쓰기, 미인증 요청, 이벤트 변경·삭제, 큐 재시도와 트랜잭션 실패를 테스트합니다.

## 운영과 비용

공식 [Firebase 요금표](https://firebase.google.com/pricing), [Firestore 할당량](https://firebase.google.com/docs/firestore/quotas), [지역별 단가](https://cloud.google.com/firestore/pricing)를 기준으로 확인했습니다. Spark와 Blaze의 Firestore Standard 무료 할당은 프로젝트당 무료 데이터베이스 하나에 저장 1 GiB, 읽기 50,000회/일, 쓰기 20,000회/일, 삭제 20,000회/일, 외부 전송 10 GiB/월입니다. 일일 할당은 태평양 시간 기준 자정 무렵 초기화됩니다. TTL 삭제, PITR, 관리형 백업·복원 등은 무료 범위가 없고 결제 활성화가 필요합니다.

Firebase Auth 요금표의 **Identity Platform 사용 시** 일반 인증은 월 활성 사용자 50,000명까지 무료이고 그 이후 별도 단가가 적용됩니다. Spark의 Identity Platform에는 별도의 일일 한도도 있으므로 일반 Firebase Auth와 혼동하지 말고 프로젝트 설정과 최신 [인증 한도](https://firebase.google.com/docs/auth/limits)를 확인해야 합니다. 사용자 생성 및 API에도 별도 한도가 있습니다. 이 수치는 Google Drive 권한 사용량을 포함한 무제한 보장이 아닙니다.

규모 산정 예시로 활성 사용자 한 명이 하루 읽기 100회·쓰기 20회를 일으킨다고 가정하면 100명은 읽기 10,000회·쓰기 2,000회, 1,000명은 읽기 100,000회·쓰기 20,000회입니다. 이는 **가정에 따른 요청량 예시이지 실제 측정치나 청구액이 아닙니다**. 실제 읽기는 초기 동기화, 재연결 리스너, 쿼리·인덱스·Rules 조회에 따라 증가하고 저장에는 문서·인덱스 오버헤드가 포함됩니다. 오프라인 로컬 캐시 자체가 서버 요청을 만들지는 않지만 재연결과 동기화 읽기는 과금될 수 있습니다. 지역·사용량·백업·전송량이 미정이므로 예상 금액은 확정할 수 없습니다. 예산 알림은 지출 상한이 아니며, 도입 전 지역별 계산기와 사용량 측정·알림·장애 대응을 마련합니다.

## 설정과 마이그레이션 제안

사용자가 Firebase 프로젝트와 웹 앱을 만들고 Google 로그인 공급자를 활성화하며 GitHub Pages의 정확한 도메인을 인증 허용 목록에 추가해야 합니다. Firestore Standard 데이터베이스의 지역과 요금제를 선택하고 테스트 환경부터 기본 거부 규칙을 설정해야 합니다. 공개 Firebase 웹 구성값은 클라이언트 식별용이지 서버 비밀키가 아니며, 접근 통제는 인증과 규칙에 맡깁니다. 서비스 계정 키·클라이언트 시크릿은 번들에 넣지 않습니다. 운영 배포 전 개인정보 안내, 예산·복구 정책 및 Firebase 설정을 검토해야 합니다.

1. 각 기존 로컬 모드와 계정 모드를 **별도로** JSON 및 계정 이벤트 아카이브로 백업하고 복원 가능성을 확인합니다.
2. Firebase 계정 연결 후 인증된 UID와 Google 공급자의 식별자를 확인하고 기존 Google `sub`와 정확히 일치할 때만 해당 계정 캐시·Drive 이력을 선택합니다. 이메일이나 표시 이름으로 계정을 연결하지 않습니다. 불일치·미확인 시 중단합니다.
3. 기존 데이터의 스키마, 기록·단어·계획 건수, 이벤트 그래프와 충돌을 검사하고 읽기 전용 원본을 보존합니다. 로컬 모드 데이터를 가져올지는 사용자가 별도로 결정하며 자동 혼합하지 않습니다.
4. 고유 이전 ID로 이전 목록을 단계적으로 업로드하고 기존 Firestore 데이터가 있으면 덮어쓰지 않고 별도 병합·충돌 처리합니다. 중단·재실행은 같은 ID로 멱등 처리합니다.
5. 서버에서 확인한 이벤트·청크의 ID와 내용 해시, 데이터 건수와 주요 설정·진도를 대조한 뒤에만 이전 완료 표시와 양방향 동기화를 켭니다. 불일치·권한 오류·네트워크 중단 시 원본과 큐를 유지합니다. 기존 Drive 데이터와 로컬 백업은 자동 삭제하지 않습니다.

## 구현 및 검증 게이트

설계 승인과 저장·전송 원칙 변경 전에는 구현하지 않습니다. 승인 후에도 테스트 프로젝트 설정 → Auth 영속화 → 규칙과 에뮬레이터 → IndexedDB 큐 → 검증 가능한 이전 → 양방향 동기화·충돌 해결 → 제한 배포 순서로 진행합니다. 실제 전환 전 백업 복원, 보안 규칙, 비용과 개인정보를 재검토합니다.

자동 테스트와 실계정 테스트를 구분합니다. 실제 Google 계정 및 별도 PC·모바일 브라우저로 최초 로그인, F5/Ctrl+F5, 브라우저 종료·재접속, 다른 기기 연결, 양방향 학습, 오프라인 복귀, 동시 학습, 로그아웃·계정 전환과 마이그레이션을 검증해야 합니다. 별도로 에뮬레이터에서 UID 격리와 규칙을 검사합니다. **Firebase 구현 및 이 실계정·기기 검증은 아직 수행하지 않았습니다.**

공식 참고: [Auth 지속성](https://firebase.google.com/docs/auth/web/auth-state-persistence), [Google 로그인](https://firebase.google.com/docs/auth/web/google-signin), [Firebase 세션](https://firebase.google.com/docs/auth/admin/manage-sessions), [Firestore 오프라인](https://firebase.google.com/docs/firestore/manage-data/enable-offline), [트랜잭션](https://firebase.google.com/docs/firestore/manage-data/transactions), [보안 규칙](https://firebase.google.com/docs/firestore/security/rules-conditions), [Firestore 비용](https://cloud.google.com/firestore/pricing).
