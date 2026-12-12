/**
 * 서버 피드 ↔ 화면 규칙 계약 검사.
 *
 * 릴레이 서버가 실제로 만든 `/api/agent-chat/feed` 응답(JSON)을 그대로 넣어
 * 화면 규칙(logic.js)이 회의를 제대로 해석하는지 확인한다.
 * (백엔드 본문 형식과 프런트 파싱이 어긋나는 사고를 막는 용도)
 *
 *   deno run --allow-read tools/feed_contract_test.js /tmp/feed.json "회의 주제"
 */
import '../assets/logic.js';

const path = Deno.args[0];
const topic = Deno.args[1] || '';
if (!path) {
  console.error('사용법: deno run --allow-read tools/feed_contract_test.js <feed.json> [주제]');
  Deno.exit(2);
}

const L = globalThis.AIOfficeLogic;
const payload = JSON.parse(Deno.readTextFileSync(path));
const items = payload.items || [];
let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
  } else {
    failures.push(name + (detail ? ' → ' + detail : ''));
  }
}

const meeting = items.filter((item) => item.meeting_id);
check('회의 항목이 있다', meeting.length > 0, 'items=' + items.length);

const turns = meeting.map((item) => L.parseMeeting(item.message));
check(
  '모든 회의 본문이 머리말 형식과 맞는다',
  turns.every((parsed) => parsed !== null),
  JSON.stringify(turns.map((parsed) => (parsed ? parsed.turn : 'X')))
);
check('첫 턴은 agent-room', meeting.length > 0 && meeting[0].source === 'agent-room', meeting[0] && meeting[0].source);
check(
  '첫 턴 주제가 원문 그대로',
  turns.length > 0 && turns[0].topic === topic,
  turns.length > 0 ? turns[0].topic : 'none'
);
check(
  '턴 번호가 1..max 로 이어진다',
  turns.every((parsed, index) => parsed && parsed.turn === index + 1),
  JSON.stringify(turns.map((parsed) => (parsed ? parsed.turn : 0)))
);
check(
  '2턴부터 직전 답변을 인용한다',
  meeting.slice(1).every((item, index) => item.message.includes('> ' + meeting[index].reply)),
  'quote missing'
);
check(
  '발언자가 교대한다',
  meeting.slice(1).every((item, index) => item.source !== meeting[index].source),
  JSON.stringify(meeting.map((item) => item.source))
);

const plan = L.planRoom(items, false);
check('첫 말풍선은 내 주제', plan.length > 0 && plan[0].type === 'me' && plan[0].text === topic, plan[0] && plan[0].text);
check(
  '머리말이 화면에 남지 않는다',
  plan.every((entry) => entry.text === undefined || entry.text.indexOf('[자동 회의') !== 0),
  'header leaked'
);
const relayEntries = plan.filter((entry) => entry.type === 'relay');
check(
  '2턴 이후는 배지로 접힌다',
  relayEntries.length === Math.max(0, meeting.length - 1),
  relayEntries.length + ' vs ' + (meeting.length - 1)
);
check(
  '배지 문구 형식',
  relayEntries.every((entry) => /^🤝 회의 \d+\/\d+ · (피클AI|메타 뮤즈)(에게 전달 중| 답변 도착)$/.test(entry.text)),
  JSON.stringify(relayEntries.map((entry) => entry.text))
);
check(
  '답변 말풍선이 모두 회의 배지를 단다',
  plan
    .filter((entry) => entry.type === 'pickle' || entry.type === 'muse')
    .every((entry) => entry.meeting && entry.meeting.turn >= 1),
  'badge missing'
);

console.log('통과 ' + passed + '건 (항목 ' + items.length + ', 회의 ' + meeting.length + '턴)');
if (failures.length) {
  for (const failure of failures) {
    console.log('  ✗ ' + failure);
  }
  Deno.exit(1);
}
console.log('서버 피드 ↔ 화면 계약 검사 통과');
