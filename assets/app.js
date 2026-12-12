/**
 * AI 비서실 대시보드 (GitHub Pages 정적 호스팅용, 빌드 없음)
 *
 * - Google 로그인(GIS) → 세션 토큰은 sessionStorage 에만 저장
 * - 401 을 받으면 자동으로 로그아웃 화면으로 돌아간다
 * - 비밀값은 이 파일에 없다(config.js 의 공개 값만 사용)
 * - 문법은 ES2017 범위로 유지한다(구형 모바일 브라우저 포함)
 */
(function () {
  'use strict';

  var CONFIG = window.AI_OFFICE_CONFIG || {};
  var Logic = window.AIOfficeLogic || {};
  var SESSION_KEY = 'aiOffice.session';
  var TURNS_KEY = 'aiOffice.meetingTurns';
  var POLL_OFFICE_MS = 25000;
  var POLL_ROOM_MS = 26000;
  var TURN_CHOICES = [4, 6, 8];

  var state = {
    tab: 'office',
    mode: 'single',
    turns: 4,
    roomTarget: 'pickle',
    officeItems: [],
    seenReplies: {},
    officePending: 0,
    roomItems: [],
    roomTidy: false,
    lastFeedRaw: '',
    timers: {},
    busy: false
  };
  var els = {};

  /* ------------------------------------------------------------------ */
  /* 작은 도구                                                          */
  /* ------------------------------------------------------------------ */
  function $(id) {
    return document.getElementById(id);
  }

  function baseUrl() {
    return String(CONFIG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  }

  function apiPath(path) {
    return baseUrl() + path;
  }

  function timeLabel(iso) {
    return Logic.timeLabel(iso);
  }

  function speakerOf(source) {
    return Logic.speakerOf(source);
  }

  function speakerName(kind) {
    return Logic.speakerName(kind);
  }

  function toast(message) {
    if (!els.toast) {
      return;
    }
    els.toast.textContent = message;
    els.toast.hidden = false;
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      els.toast.hidden = true;
    }, 3200);
  }

  /* ------------------------------------------------------------------ */
  /* 세션                                                               */
  /* ------------------------------------------------------------------ */
  function getSession() {
    try {
      return JSON.parse(window.sessionStorage.getItem(SESSION_KEY) || 'null');
    } catch (error) {
      return null;
    }
  }

  function setSession(session) {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function clearSession() {
    window.sessionStorage.removeItem(SESSION_KEY);
  }

  function sessionIsFresh(session) {
    if (!session || !session.token) {
      return false;
    }
    if (!session.expires_at) {
      return true;
    }
    return Number(session.expires_at) * 1000 > Date.now() + 30000;
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                */
  /* ------------------------------------------------------------------ */
  function requestJson(path, options) {
    var opts = options || {};
    var headers = { Accept: 'application/json' };
    var session = getSession();

    if (opts.auth !== false && session && session.token) {
      headers.Authorization = 'Bearer ' + session.token;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (!baseUrl()) {
      return Promise.reject(new Error('config.js 의 RELAY_BASE_URL 을 먼저 넣어 주세요.'));
    }

    var init = { method: opts.method || 'GET', headers: headers };
    if (opts.body !== undefined) {
      init.body = JSON.stringify(opts.body);
    }

    return fetch(apiPath(path), init).then(
      function (response) {
        if (response.status === 401 && opts.silent401 !== true) {
          lockScreen('세션이 만료됐어요. 다시 로그인해 주세요.');
          return Promise.reject(new Error('unauthorized'));
        }
        return response
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (!response.ok) {
              var detail = data && data.detail ? data.detail : '요청 실패 (' + response.status + ')';
              throw new Error(detail);
            }
            return data;
          });
      },
      function () {
        throw new Error('서버에 닿지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
    );
  }

  /* ------------------------------------------------------------------ */
  /* 화면 전환                                                          */
  /* ------------------------------------------------------------------ */
  function gateNote(message) {
    if (!els.gateNote) {
      return;
    }
    els.gateNote.textContent = message;
    els.gateNote.hidden = !message;
  }

  function showGate(message) {
    els.app.hidden = true;
    els.gate.hidden = false;
    gateNote(message || '');
  }

  function showApp(session) {
    els.gate.hidden = true;
    els.app.hidden = false;
    els.meEmail.textContent = session && session.email ? session.email : '';
    if (session && session.picture) {
      els.mePhoto.src = session.picture;
      els.mePhoto.hidden = false;
    } else {
      els.mePhoto.hidden = true;
    }
  }

  function lockScreen(message) {
    stopTimers();
    clearSession();
    state.officeItems = [];
    state.roomItems = [];
    state.seenReplies = {};
    state.lastFeedRaw = '';
    renderOffice();
    renderRoom();
    showGate(message || '다시 로그인해 주세요.');
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.disableAutoSelect();
    }
  }

  function startApp() {
    var session = getSession();
    if (!sessionIsFresh(session)) {
      lockScreen('세션이 만료됐어요. 다시 로그인해 주세요.');
      return;
    }
    showApp(session);
    switchTab('office');
    startTimers();
    refreshActive();
  }

  function switchTab(name) {
    state.tab = name === 'room' ? 'room' : 'office';
    var tabs = document.querySelectorAll('.tab');
    for (var index = 0; index < tabs.length; index += 1) {
      var tab = tabs[index];
      var active = tab.getAttribute('data-tab') === state.tab;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    els.panelOffice.classList.toggle('is-active', state.tab === 'office');
    els.panelRoom.classList.toggle('is-active', state.tab === 'room');
    refreshActive();
  }

  function refreshActive() {
    if (!getSession()) {
      return;
    }
    if (state.tab === 'office') {
      pollOffice();
    } else {
      pollRoom();
    }
  }

  function startTimers() {
    stopTimers();
    state.timers.office = window.setInterval(pollOffice, POLL_OFFICE_MS);
    state.timers.room = window.setInterval(pollRoom, POLL_ROOM_MS);
  }

  function stopTimers() {
    if (state.timers.office) {
      window.clearInterval(state.timers.office);
    }
    if (state.timers.room) {
      window.clearInterval(state.timers.room);
    }
    state.timers = {};
  }

  /* ------------------------------------------------------------------ */
  /* Google 로그인                                                      */
  /* ------------------------------------------------------------------ */
  function setupGoogle() {
    if (!CONFIG.GOOGLE_CLIENT_ID) {
      gateNote('config.js 의 GOOGLE_CLIENT_ID 를 먼저 넣어 주세요.');
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      // GIS 스크립트가 아직 안 왔다. onload 가 다시 부르고, 5초 뒤에도 없으면 안내한다.
      if (!state.gisWarned) {
        state.gisWarned = true;
        window.setTimeout(function () {
          if (!(window.google && window.google.accounts && window.google.accounts.id)) {
            gateNote('Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인하고 새로고침해 주세요.');
          }
        }, 5000);
      }
      return;
    }
    gateNote('');
    window.google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: onCredential,
      ux_mode: 'popup',
      auto_select: false,
      cancel_on_tap_outside: true
    });
    els.gsiButton.innerHTML = '';
    window.google.accounts.id.renderButton(els.gsiButton, {
      type: 'standard',
      theme: 'filled_black',
      size: 'large',
      text: 'signin_with',
      shape: 'pill',
      logo_alignment: 'left',
      locale: 'ko',
      width: 280
    });
  }

  function onCredential(response) {
    if (!response || !response.credential) {
      return;
    }
    requestJson('/api/auth/google', {
      method: 'POST',
      auth: false,
      silent401: true,
      body: { id_token: response.credential }
    })
      .then(function (data) {
        setSession({
          token: data.token,
          email: data.email,
          name: data.name,
          picture: data.picture,
          expires_at: data.expires_at
        });
        startApp();
      })
      .catch(function (error) {
        gateNote('로그인에 실패했어요: ' + error.message);
      });
  }

  /* ------------------------------------------------------------------ */
  /* 탭 1 · 비서실 지시                                                 */
  /* ------------------------------------------------------------------ */
  function upsertOfficeItem(item) {
    for (var index = 0; index < state.officeItems.length; index += 1) {
      if (state.officeItems[index].id === item.id) {
        state.officeItems[index] = item;
        return;
      }
    }
    state.officeItems.push(item);
  }

  function officeCard(item) {
    var kind = speakerOf(item.source);
    var card = document.createElement('div');
    card.className = 'card';

    var head = document.createElement('div');
    head.className = 'card-head';
    var to = document.createElement('span');
    to.textContent = speakerName(kind) + '에게';
    var when = document.createElement('span');
    when.textContent = timeLabel(item.created_at);
    head.appendChild(to);
    head.appendChild(when);
    card.appendChild(head);

    var question = document.createElement('div');
    question.className = 'card-q';
    question.textContent = item.message;
    card.appendChild(question);

    var answer = document.createElement('div');
    if (item.status === 'done' && item.reply) {
      answer.className = 'card-a ' + kind;
      answer.textContent = item.reply;
    } else {
      answer.className = 'card-a waiting';
      answer.textContent = '답변을 기다리는 중이에요…';
    }
    card.appendChild(answer);
    return card;
  }

  function renderOffice() {
    var thread = els.officeThread;
    if (!thread) {
      return;
    }
    thread.innerHTML = '';
    if (!state.officeItems.length) {
      var empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = '대상(피클AI·메타 뮤즈)을 고르고 한 번만 물어볼 지시를 적어 주세요.';
      thread.appendChild(empty);
      return;
    }
    for (var index = 0; index < state.officeItems.length; index += 1) {
      thread.appendChild(officeCard(state.officeItems[index]));
    }
    thread.scrollTop = thread.scrollHeight;
  }

  function updateOfficeStatus() {
    var waiting = 0;
    for (var index = 0; index < state.officeItems.length; index += 1) {
      if (state.officeItems[index].status !== 'done') {
        waiting += 1;
      }
    }
    state.officePending = waiting;
    if (!els.officeStatus) {
      return;
    }
    els.officeStatus.textContent = Logic.officeStatusText(state.officeItems);
  }

  function pollOffice() {
    if (state.tab !== 'office' || !getSession()) {
      return;
    }
    requestJson('/api/muse-chat/replies?limit=40')
      .then(function (data) {
        var fresh = [];
        var items = data.items || [];
        for (var index = 0; index < items.length; index += 1) {
          var item = items[index];
          if (item.meeting_id || state.seenReplies[item.id]) {
            continue; // 회의 항목은 채팅방에서 본다
          }
          state.seenReplies[item.id] = true;
          fresh.push(item);
          upsertOfficeItem(item);
        }
        if (!fresh.length) {
          return;
        }
        renderOffice();
        updateOfficeStatus();
        ackItems(fresh);
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') {
          toast(error.message);
        }
      });
  }

  function ackItems(items) {
    var ids = [];
    for (var index = 0; index < items.length; index += 1) {
      ids.push(items[index].id);
    }
    if (!ids.length) {
      return;
    }
    // 화면에 띄운 즉시 확인 처리한다.
    requestJson('/api/muse-chat/ack', { method: 'POST', body: { ids: ids } }).catch(function () {
      /* 확인 실패는 다음 폴링에서 다시 시도된다 */
    });
  }

  function sendOffice() {
    var text = els.officeInput.value.trim();
    if (!text) {
      toast('보낼 내용을 적어 주세요.');
      return;
    }
    if (state.busy) {
      return;
    }
    state.busy = true;
    els.officeSend.disabled = true;
    requestJson('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, target: els.officeTarget.value, meeting_turns: 1 }
    })
      .then(function (data) {
        els.officeInput.value = '';
        if (data.item) {
          upsertOfficeItem(data.item);
        }
        renderOffice();
        updateOfficeStatus();
        pollOffice();
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') {
          toast(error.message);
        }
      })
      .then(function () {
        state.busy = false;
        els.officeSend.disabled = false;
      });
  }

  /* ------------------------------------------------------------------ */
  /* 탭 2 · 에이전트 채팅방                                             */
  /* ------------------------------------------------------------------ */
  function turnBadge(meeting) {
    var badge = document.createElement('span');
    badge.className = 'turn-badge';
    badge.textContent = Logic.turnBadgeText(meeting);
    return badge;
  }

  function bubbleRow(kind, text, options) {
    var opts = options || {};
    var row = document.createElement('div');
    row.className = 'row ' + (kind === 'me' ? 'me' : 'ai ' + kind);

    if (kind !== 'me') {
      var avatar = document.createElement('div');
      avatar.className = 'avatar ' + kind;
      avatar.textContent = kind === 'pickle' ? '🥒' : '🟣';
      row.appendChild(avatar);
    }

    var wrap = document.createElement('div');
    wrap.className = 'bubble-wrap';

    if (kind !== 'me') {
      var name = document.createElement('div');
      name.className = 'name';
      var nameText = document.createElement('span');
      nameText.textContent = speakerName(kind);
      name.appendChild(nameText);
      if (opts.meeting) {
        name.appendChild(turnBadge(opts.meeting));
      }
      wrap.appendChild(name);
    } else if (opts.meeting) {
      var myName = document.createElement('div');
      myName.className = 'name';
      myName.appendChild(turnBadge(opts.meeting));
      wrap.appendChild(myName);
    }

    var bubble = document.createElement('div');
    bubble.className = 'bubble' + (opts.typing ? ' is-typing' : '');
    bubble.textContent = text;
    wrap.appendChild(bubble);

    if (opts.time) {
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = opts.time;
      wrap.appendChild(meta);
    }

    row.appendChild(wrap);
    return row;
  }

  function relayBadge(text) {
    var wrap = document.createElement('div');
    wrap.className = 'relay';
    var badge = document.createElement('span');
    badge.textContent = text;
    wrap.appendChild(badge);
    return wrap;
  }

  function noteLine(text) {
    var note = document.createElement('div');
    note.className = 'note-line';
    note.textContent = text;
    return note;
  }

  /* 화면 계획(Logic.planRoom) → 실제 DOM */
  function planNode(entry) {
    if (entry.type === 'relay') {
      return relayBadge(entry.text);
    }
    if (entry.type === 'note') {
      return noteLine(entry.text);
    }
    return bubbleRow(entry.type, entry.text, {
      meeting: entry.meeting,
      time: entry.time,
      typing: entry.typing
    });
  }

  function renderRoom() {
    var thread = els.roomThread;
    if (!thread) {
      return;
    }
    thread.innerHTML = '';
    if (!state.roomItems.length) {
      var empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = '아직 대화가 없어요. 아래에 주제를 적으면 메타 뮤즈와 피클AI가 회의를 시작해요.';
      thread.appendChild(empty);
      return;
    }

    var plan = Logic.planRoom(state.roomItems, state.roomTidy);
    for (var index = 0; index < plan.length; index += 1) {
      thread.appendChild(planNode(plan[index]));
    }
    thread.scrollTop = thread.scrollHeight;
  }

  function updateRoomStatus(items) {
    if (!els.roomStatus) {
      return;
    }
    els.roomStatus.textContent = Logic.roomStatusText(items);
  }

  function pollRoom() {
    if (state.tab !== 'room' || !getSession()) {
      return;
    }
    requestJson('/api/agent-chat/feed?limit=100')
      .then(function (data) {
        var items = data.items || [];
        var raw = JSON.stringify(items);
        state.roomItems = items;
        updateRoomStatus(items);
        if (raw !== state.lastFeedRaw) {
          state.lastFeedRaw = raw;
          renderRoom();
        }
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') {
          toast(error.message);
        }
      });
  }

  function sendRoom() {
    var text = els.roomInput.value.trim();
    if (!text) {
      toast(state.mode === 'meeting' ? '회의 주제를 적어 주세요.' : '보낼 내용을 적어 주세요.');
      return;
    }
    if (state.busy) {
      return;
    }
    var body =
      state.mode === 'meeting'
        ? { message: text, meeting_turns: state.turns }
        : { message: text, target: els.roomTarget.value, meeting_turns: 1 };

    state.busy = true;
    els.roomSend.disabled = true;
    requestJson('/api/muse-chat/send', { method: 'POST', body: body })
      .then(function () {
        els.roomInput.value = '';
        state.lastFeedRaw = '';
        pollRoom();
      })
      .catch(function (error) {
        if (error.message !== 'unauthorized') {
          toast(error.message);
        }
      })
      .then(function () {
        state.busy = false;
        els.roomSend.disabled = false;
      });
  }

  /* ------------------------------------------------------------------ */
  /* 입력 모드 · 턴 알약                                                 */
  /* ------------------------------------------------------------------ */
  function loadTurns() {
    var saved = parseInt(window.sessionStorage.getItem(TURNS_KEY) || '', 10);
    if (TURN_CHOICES.indexOf(saved) !== -1) {
      state.turns = saved;
    }
  }

  function paintTurns() {
    var pills = document.querySelectorAll('.pill');
    for (var index = 0; index < pills.length; index += 1) {
      pills[index].classList.toggle('is-active', parseInt(pills[index].getAttribute('data-turns'), 10) === state.turns);
    }
  }

  function setMode(mode) {
    state.mode = mode === 'meeting' ? 'meeting' : 'single';
    els.modeSingle.classList.toggle('is-active', state.mode === 'single');
    els.modeMeeting.classList.toggle('is-active', state.mode === 'meeting');
    els.turnPills.hidden = state.mode !== 'meeting';
    els.roomTarget.hidden = state.mode === 'meeting';
    els.modeHint.textContent = Logic.modeHintText(state.mode, state.turns, els.roomTarget.value);
    els.roomInput.placeholder = Logic.inputPlaceholder(state.mode);
  }

  function setTurns(turns) {
    if (TURN_CHOICES.indexOf(turns) === -1) {
      return;
    }
    state.turns = turns;
    window.sessionStorage.setItem(TURNS_KEY, String(turns));
    paintTurns();
    els.modeHint.textContent = Logic.modeHintText(state.mode, turns, els.roomTarget.value);
  }

  /* ------------------------------------------------------------------ */
  /* 이벤트 연결                                                        */
  /* ------------------------------------------------------------------ */
  function bind() {
    var tabs = document.querySelectorAll('.tab');
    for (var index = 0; index < tabs.length; index += 1) {
      tabs[index].addEventListener('click', function (event) {
        switchTab(event.currentTarget.getAttribute('data-tab'));
      });
    }

    els.logout.addEventListener('click', function () {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
      lockScreen('로그아웃했어요.');
      setupGoogle();
    });

    els.officeSend.addEventListener('click', sendOffice);
    els.officeInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        sendOffice();
      }
    });

    els.roomSend.addEventListener('click', sendRoom);
    els.roomInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        sendRoom();
      }
    });

    els.modeSingle.addEventListener('click', function () {
      setMode('single');
    });
    els.modeMeeting.addEventListener('click', function () {
      setMode('meeting');
    });

    var pills = document.querySelectorAll('.pill');
    for (var p = 0; p < pills.length; p += 1) {
      pills[p].addEventListener('click', function (event) {
        setTurns(parseInt(event.currentTarget.getAttribute('data-turns'), 10));
      });
    }

    els.roomTarget.addEventListener('change', function () {
      if (state.mode === 'single') {
        setMode('single');
      }
    });

    els.roomTidy.addEventListener('click', function () {
      state.roomTidy = true;
      els.roomTidy.hidden = true;
      els.roomUndo.hidden = false;
      renderRoom();
    });

    els.roomUndo.addEventListener('click', function () {
      state.roomTidy = false;
      els.roomUndo.hidden = true;
      els.roomTidy.hidden = false;
      renderRoom();
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopTimers();
      } else if (getSession()) {
        startTimers();
        refreshActive();
      }
    });
  }

  function collectElements() {
    els.gate = $('gate');
    els.gateNote = $('gate-note');
    els.gsiButton = $('gsi-button');
    els.app = $('app');
    els.meEmail = $('me-email');
    els.mePhoto = $('me-photo');
    els.logout = $('logout');
    els.panelOffice = $('panel-office');
    els.panelRoom = $('panel-room');
    els.officeThread = $('office-thread');
    els.officeTarget = $('office-target');
    els.officeInput = $('office-input');
    els.officeSend = $('office-send');
    els.officeStatus = $('office-status');
    els.roomThread = $('room-thread');
    els.roomStatus = $('room-status');
    els.roomTarget = $('room-target');
    els.roomInput = $('room-input');
    els.roomSend = $('room-send');
    els.modeSingle = $('mode-single');
    els.modeMeeting = $('mode-meeting');
    els.turnPills = $('turn-pills');
    els.modeHint = $('mode-hint');
    els.roomTidy = $('room-tidy');
    els.roomUndo = $('room-undo');
    els.toast = $('toast');
  }

  function init() {
    collectElements();
    if (!window.AIOfficeLogic) {
      gateNote('화면 규칙(logic.js)을 불러오지 못했어요. 새로고침해 주세요.');
      return;
    }
    Logic = window.AIOfficeLogic;
    bind();
    loadTurns();
    paintTurns();
    setMode('single');
    window.__aiOfficeGisReady = setupGoogle;
    setupGoogle();

    var session = getSession();
    if (sessionIsFresh(session)) {
      startApp();
    } else {
      if (session) {
        clearSession();
      }
      showGate('');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
