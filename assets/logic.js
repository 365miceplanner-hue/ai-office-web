/**
 * AI 비서실 화면 규칙(순수 함수만) — DOM 없이도 검증할 수 있게 분리했다.
 * app.js 가 이 파일을 먼저 불러 쓰고, tools/logic_test.js 가 deno 로 검사한다.
 */
(function (global) {
  'use strict';

  var MEETING_RE = /^\[자동 회의\s*(\d+)\s*\/\s*(\d+)\]\s*주제\s*[:：]\s*([\s\S]*)$/;

  function parseMeeting(message) {
    var match = MEETING_RE.exec(String(message || '').trim());
    if (!match) {
      return null;
    }
    return { turn: parseInt(match[1], 10), max: parseInt(match[2], 10), topic: match[3].trim() };
  }

  function speakerOf(source) {
    return source === 'pickle' ? 'pickle' : 'muse';
  }

  function speakerName(kind) {
    return kind === 'pickle' ? '피클AI' : '메타 뮤즈';
  }

  function toDate(iso) {
    if (!iso) {
      return null;
    }
    // 서버는 마이크로초(6자리)를 준다. Safari 는 3자리까지만 안정적으로 읽는다.
    var normalized = String(iso).replace(/\.(\d{3})\d+/, '.$1');
    var date = new Date(normalized);
    return isNaN(date.getTime()) ? null : date;
  }

  function timeLabel(iso) {
    var date = toDate(iso);
    if (!date) {
      return '';
    }
    var hours = date.getHours();
    var minutes = date.getMinutes();
    return (hours < 10 ? '0' : '') + hours + ':' + (minutes < 10 ? '0' : '') + minutes;
  }

  /**
   * 채팅방에 그릴 것들을 순서대로 계획한다.
   * - 1턴 머리말([자동 회의 n/m] 주제:)은 떼고 주제 원문만 내 말풍선으로 보여 준다.
   * - 2턴 이후 중계문은 가운데 한 줄 배지(type: 'relay')로 접는다.
   * - 답이 오면 그 AI 의 말풍선, 아직이면 typing 말풍선.
   */
  function planRoom(items, tidy, tidyKeep) {
    var keep = tidyKeep || 6;
    var plan = [];
    var topicShown = {};
    var list = items || [];

    for (var index = 0; index < list.length; index += 1) {
      var item = list[index];
      var meeting = parseMeeting(item.message);
      var kind = speakerOf(item.source);

      if (meeting && meeting.turn > 1) {
        plan.push({
          type: 'relay',
          text:
            '🤝 회의 ' +
            meeting.turn +
            '/' +
            meeting.max +
            ' · ' +
            speakerName(kind) +
            (item.status === 'done' ? ' 답변 도착' : '에게 전달 중')
        });
      } else if (meeting) {
        if (!topicShown[item.meeting_id]) {
          topicShown[item.meeting_id] = true;
          plan.push({
            type: 'me',
            text: meeting.topic,
            meeting: meeting,
            time: timeLabel(item.created_at)
          });
        }
      } else if (item.source !== 'agent-room') {
        plan.push({ type: 'me', text: item.message, time: timeLabel(item.created_at) });
      }

      if (item.status === 'done' && item.reply) {
        plan.push({
          type: kind,
          text: item.reply,
          meeting: meeting,
          time: timeLabel(item.replied_at || item.created_at)
        });
      } else {
        plan.push({ type: kind, text: '답변을 준비하고 있어요', meeting: meeting, typing: true });
      }
    }

    if (tidy && plan.length > keep) {
      return [{ type: 'note', text: '이전 대화 ' + (plan.length - keep) + '개는 정리했어요.' }].concat(
        plan.slice(-keep)
      );
    }
    return plan;
  }

  function pendingCount(items) {
    var count = 0;
    var list = items || [];
    for (var index = 0; index < list.length; index += 1) {
      if (list[index].status !== 'done') {
        count += 1;
      }
    }
    return count;
  }

  function roomStatusText(items) {
    return pendingCount(items) > 0 ? '다음 답변을 기다려요' : '쉬는 중 · 다음 질문을 기다려요';
  }

  function officeStatusText(items) {
    return pendingCount(items) > 0 ? '다음 답변을 기다려요' : '답변이 도착하면 여기에 바로 표시돼요';
  }

  function modeHintText(mode, turns, target) {
    if (mode === 'meeting') {
      return '메타 뮤즈가 먼저 시작해 ' + turns + '턴 동안 피클AI와 회의해요.';
    }
    return (target === 'muse' ? '메타 뮤즈' : '피클AI') + '에게 한 번만 물어봐요.';
  }

  function inputPlaceholder(mode) {
    return mode === 'meeting' ? '회의 주제를 적어 주세요.' : '무엇을 도와드릴까요?';
  }

  function turnBadgeText(meeting) {
    return '회의 ' + meeting.turn + '/' + meeting.max;
  }

  global.AIOfficeLogic = {
    MEETING_RE: MEETING_RE,
    parseMeeting: parseMeeting,
    speakerOf: speakerOf,
    speakerName: speakerName,
    toDate: toDate,
    timeLabel: timeLabel,
    planRoom: planRoom,
    pendingCount: pendingCount,
    roomStatusText: roomStatusText,
    officeStatusText: officeStatusText,
    modeHintText: modeHintText,
    inputPlaceholder: inputPlaceholder,
    turnBadgeText: turnBadgeText
  };
})(typeof window !== 'undefined' ? window : globalThis);
