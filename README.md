# ai-office-web

AI 비서실 대시보드 — 피클 AI × 메타 뮤즈. **정적 HTML/CSS/JS**라 GitHub Pages 에서 빌드 없이 바로 뜬다.

```
index.html            로그인 게이트 + 탭 2개(비서실 지시 / 에이전트 채팅방)
config.js             공개 값 2개(GOOGLE_CLIENT_ID, RELAY_BASE_URL) — 비밀값 금지
assets/logic.js       화면 규칙(순수 함수): 머리말 떼기, 중계 접기, 상태 문구
assets/app.js         로그인·폴링·말풍선·전송
assets/style.css      모바일 우선(390px 포함), 나(노랑)·피클(민트)·뮤즈(연보라)
tools/check_frontend.py   문법·태그·id 연결·CSS 폭 점검(브라우저 없이)
tools/logic_test.js       화면 규칙 30건 (deno)
tools/feed_contract_test.js  서버 피드 ↔ 화면 계약 검사 (deno)
```

## 1. 값 넣기 (`config.js`)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",
};
```

- 두 값 모두 **공개 값**이다. 공용 키·세션 시크릿은 절대 넣지 않는다(이 파일은 공개된다).
- `GOOGLE_CLIENT_ID` 는 Render 환경변수와 같은 값이어야 한다.

## 2. GitHub Pages 게시

```bash
git init -b main
git add .
git commit -m "AI 비서실 대시보드"
git remote add origin https://github.com/<아이디>/ai-office-web.git
git push -u origin main
```

저장소 → Settings → Pages → Source: **Deploy from a branch** → Branch: `main` / `/ (root)`.
주소는 `https://<아이디>.github.io/ai-office-web/` 가 된다.

Google Cloud Console → 사용자 인증 정보 → OAuth 클라이언트(웹) → **승인된 JavaScript 원본**:
`https://<아이디>.github.io` (경로 없이 출처만) + 개발용 `http://localhost:8000`.
릴레이의 `ALLOWED_ORIGINS` 에도 같은 출처를 넣는다.

## 3. 화면 규칙

| 항목 | 동작 |
| --- | --- |
| 로그인 | Google 로그인(GIS). 세션 토큰은 **sessionStorage 에만** 저장 |
| 세션 만료 | `/api/*` 가 `401` 을 주면 즉시 로그아웃 화면으로 전환 |
| 탭 1 · 비서실 지시 | 대상(피클AI/메타 뮤즈) 선택 → 1회 질문, **25초 폴링**, 화면에 띄우면 **즉시 ack** |
| 탭 2 · 에이전트 채팅방 | **26초**마다 피드 동기화, 말풍선 대화, ‘정리·되돌리기’는 **화면에서만** |
| 3인 구분 | 나 = 오른쪽 노랑 `#FEE500`, 피클AI = 왼쪽 민트, 메타 뮤즈 = 왼쪽 연보라 (아바타·이름표·말풍선) |
| 1턴 머리말 | `[자동 회의 n/m] 주제:` 를 떼고 **주제 원문만** 표시 |
| 2턴 이후 중계문 | 노란 말풍선 대신 가운데 한 줄 배지 `🤝 회의 2/4 · 피클AI에게 전달 중` (펼치기 없음) |
| 입력 모드 | `💬 1회 질문` / `🤝 자동 회의` 토글. 회의는 `4턴 / 6턴 / 8턴` 알약(기본 4턴, sessionStorage 저장) |
| 안내 문구 | 모드·턴 수에 맞춰 힌트와 placeholder 가 바뀐다 |
| 상태줄 | 대기 중이면 `다음 답변을 기다려요` |

## 4. 점검(브라우저 없이)

```bash
python3 tools/check_frontend.py                       # 문법·태그·id·CSS·비밀값
deno run --allow-read tools/logic_test.js             # 화면 규칙 30건
deno run --allow-read tools/feed_contract_test.js /tmp/feed.json "회의 주제"
```

`check_frontend.py` 는 다음을 본다.

- app.js 문법(esprima ES2017, 없으면 deno)
- index.html 태그 짝, viewport 메타
- app.js 가 찾는 id 26개가 HTML 에 실제로 있는지
- CSS 중괄호, `@media (max-width: 480px / 390px)`, 390px 넘는 고정 width 금지, safe-area·`100dvh`
- config.js 에 비밀값 패턴이 없는지

## 5. 390px 확인 포인트

- `viewport-fit=cover` + `env(safe-area-inset-*)` 로 홈 인디케이터/노치 회피
- 말풍선 최대 폭 84~88%, 아바타 30px, 입력창은 `position` 고정 대신 패널 하단 고정(키보드에 가리지 않음)
- `100dvh` 로 모바일 브라우저 주소창 변화에 대응
- 390px 에서 이메일 말줄임, 보내기 버튼 축소, 알약 글자 12.5px
