/**
 * 화면 규칙(logic.js) 검증 — 브라우저 없이 deno 로 돌린다.
 *
 *   deno run --allow-read tools/logic_test.js
 *
 * 확인 항목
 * - 1턴 머리말([자동 회의 n/m] 주제:)은 떼고 주제 원문만 보여 준다
 * - 2턴 이후 중계문은 가운데 배지로 접힌다(말풍선 아님)
 * - 답이 오면 그 AI 말풍선(pickle·muse), 안 왔으면 typing
 * - 정리(tidy)는 화면에서만, 마지막 6개 + 안내 한 줄
 * - 상태줄·힌트 문구, 마이크로초 시각 파싱
 */
import '../assets/logic.js';

const L = globalThis.AIOfficeLogic;
let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
  } else {
    failures.push(name + (detail ? ' → ' + detail : ''));
  }
}

function equal(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), 'actual=' + JSON.stringify(actual));
}

// --------------------------------------------------------------------- //
// 1. 머리말 파싱
// --------------------------------------------------------------------- //
equal('1턴 머리말 파싱', L.parseMeeting('[자동 회의 1/4] 주제: 2027 김포 관광 예산'), {
  turn: 1,
  max: 4,
  topic: '2027 김포 관광 예산'
});
check('일반 문장은 회의가 아니다', L.parseMeeting('내일 브리핑 준비해 줘') === null);
check('전각 콜론도 읽는다', L.parseMeeting('[자동 회의 3/8] 주제：카피 세 안') !== null);
equal('speakerOf', [L.speakerOf('pickle'), L.speakerOf('web'), L.speakerOf('agent-room')], [
  'pickle',
  'muse',
  'muse'
]);

// --------------------------------------------------------------------- //
// 2. 회의 1턴 → 주제만, 머리말 없음
// --------------------------------------------------------------------- //
const topic = '2027 김포 관광 예산 확보 방안';
const meetingItems = [
  {
    id: 'a1',
    source: 'agent-room',
    status: 'done',
    message: '[자동 회의 1/4] 주제: ' + topic,
    reply: '먼저 세 가지 축으로 나눠 보겠습니다.',
    meeting_id: 'm1',
    created_at: '2026-12-12T11:20:31.123456Z',
    replied_at: '2026-12-12T11:20:40.654321Z'
  },
  {
    id: 'a2',
    source: 'pickle',
    status: 'pending',
    message:
      '[자동 회의 2/4] 주제: ' + topic + '\n\n직전 의견 (메타 뮤즈):\n> 세 가지 축\n\n위 의견을 실행 가능성·일정·도구 관점에서 검토해 주세요.',
    reply: null,
    meeting_id: 'm1',
    created_at: '2026-12-12T11:20:40.700000Z',
    replied_at: null
  }
];

const plan = L.planRoom(meetingItems, false);
equal('1턴은 내 말풍선 + 주제 원문', { type: plan[0].type, text: plan[0].text }, { type: 'me', text: topic });
check('주제에 머리말이 남지 않는다', plan[0].text.indexOf('[자동 회의') === -1, plan[0].text);
check('1턴 답변은 뮤즈 말풍선', plan[1].type === 'muse' && plan[1].text.indexOf('세 가지 축') !== -1);
equal('2턴 중계는 배지 한 줄', { type: plan[2].type, text: plan[2].text }, {
  type: 'relay',
  text: '🤝 회의 2/4 · 피클AI에게 전달 중'
});
check('중계 본문은 말풍선으로 나오지 않는다', plan[2].text.indexOf('직전 의견') === -1);
equal('아직 답이 없으면 typing 피클 말풍선', { type: plan[3].type, typing: plan[3].typing }, {
  type: 'pickle',
  typing: true
});
check('모든 AI 말풍선에 회의 배지 정보가 붙는다', plan[1].meeting.turn === 1 && plan[3].meeting.turn === 2);

// 답이 도착한 2턴
const answered = meetingItems.map((item) =>
  item.id === 'a2' ? Object.assign({}, item, { status: 'done', reply: '실행은 두 갈래로 나눕니다.' }) : item
);
const plan2 = L.planRoom(answered, false);
equal('답이 오면 배지 문구가 바뀐다', plan2[2].text, '🤝 회의 2/4 · 피클AI 답변 도착');
check('답이 오면 typing 이 사라진다', plan2[3].typing === undefined && plan2[3].text.indexOf('두 갈래') !== -1);

// --------------------------------------------------------------------- //
// 3. 1회 질문(회의 아님)
// --------------------------------------------------------------------- //
const single = L.planRoom(
  [
    {
      id: 'b1',
      source: 'pickle',
      status: 'done',
      message: '내일 아침 브리핑 준비해 줘',
      reply: '네, 7시에 정리해 둘게요.',
      meeting_id: null,
      created_at: '2026-12-12T11:30:00.000000Z',
      replied_at: '2026-12-12T11:30:10.000000Z'
    }
  ],
  false
);
equal('1회 질문: 내 질문 + 피클 답', [single[0].type, single[1].type], ['me', 'pickle']);
check('1회 질문에는 회의 배지가 없다', single[0].meeting === null || single[0].meeting === undefined);

// --------------------------------------------------------------------- //
// 4. 정리(화면에서만) + 상태줄
// --------------------------------------------------------------------- //
const many = [];
for (let index = 1; index <= 6; index += 1) {
  many.push({
    id: 'c' + index,
    source: index % 2 === 1 ? 'agent-room' : 'pickle',
    status: 'done',
    message: '[자동 회의 ' + index + '/6] 주제: 주제' + (index > 1 ? '\n\n직전 의견' : ''),
    reply: '답 ' + index,
    meeting_id: 'm9',
    created_at: '2026-12-12T12:00:0' + index + '.000000Z',
    replied_at: '2026-12-12T12:00:0' + index + '.500000Z'
  });
}
const tidyPlan = L.planRoom(many, true);
equal('정리는 안내 1줄 + 마지막 6개', [tidyPlan[0].type, tidyPlan.length], ['note', 7]);
check('정리 안내에 개수가 적힌다', tidyPlan[0].text.indexOf('이전 대화') === 0, tidyPlan[0].text);

equal('답변 대기 상태줄', L.roomStatusText(meetingItems), '다음 답변을 기다려요');
equal('모두 답하면 쉬는 중', L.roomStatusText(answered), '쉬는 중 · 다음 질문을 기다려요');
equal(
  '대기가 없으면 쉬는 중',
  L.roomStatusText([{ status: 'done' }]),
  '쉬는 중 · 다음 질문을 기다려요'
);
equal('지시 탭 상태줄(대기)', L.officeStatusText([{ status: 'pending' }]), '다음 답변을 기다려요');
equal(
  '지시 탭 상태줄(완료)',
  L.officeStatusText([{ status: 'done' }]),
  '답변이 도착하면 여기에 바로 표시돼요'
);

// --------------------------------------------------------------------- //
// 5. 힌트·배지·시각
// --------------------------------------------------------------------- //
equal('회의 힌트', L.modeHintText('meeting', 6, 'pickle'), '메타 뮤즈가 먼저 시작해 6턴 동안 피클AI와 회의해요.');
equal('1회 질문 힌트', L.modeHintText('single', 4, 'muse'), '메타 뮤즈에게 한 번만 물어봐요.');
equal('회의 placeholder', L.inputPlaceholder('meeting'), '회의 주제를 적어 주세요.');
equal('1회 placeholder', L.inputPlaceholder('single'), '무엇을 도와드릴까요?');
equal('턴 배지', L.turnBadgeText({ turn: 3, max: 8 }), '회의 3/8');
check('마이크로초 시각 파싱', L.toDate('2026-12-12T11:20:31.123456Z') !== null);
check('잘못된 시각은 null', L.toDate('not-a-date') === null);
check('시각 표시 00:00 형태', /^\d{2}:\d{2}$/.test(L.timeLabel('2026-12-12T11:20:31.123456Z')));

// --------------------------------------------------------------------- //
console.log('통과 ' + passed + '건');
if (failures.length) {
  for (const failure of failures) {
    console.log('  ✗ ' + failure);
  }
  console.log('실패 ' + failures.length + '건');
  Deno.exit(1);
}
console.log('모든 화면 규칙 검증 통과');
