
/* TeamSync 房间管理：本地多房间演示版。
 * 房间保存在当前浏览器 localStorage；
 * 跨设备同步需要接入 A 组服务端。
 */
(function () {
  'use strict';

  const STATE_KEY = 'teamsync-c-demo';
  const ROOMS_KEY = 'teamsync-c-rooms';

  function makeId() {
    return window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  function readJSON(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value == null ? fallback : value;
    } catch (_) {
      return fallback;
    }
  }

  function normalizeRoom(room, code) {
    room = room && typeof room === 'object' ? room : {};
    return {
      id: String(code || room.id || ''),
      name: room.name || '项目讨论室',
      members: Array.isArray(room.members) ? room.members : [],
      cards: Array.isArray(room.cards) ? room.cards : [],
      comments: Array.isArray(room.comments) ? room.comments : []
    };
  }

  window.TeamSync = window.TeamSync || {};
  const T = window.TeamSync;

  T.adapters = T.adapters || {};
  T.state = T.state || { room: null, summary: null };
  T.id = makeId;

  T.el = id => document.getElementById(id);

  T.text = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value == null ? '' : String(value);
    return node;
  };

  T.save = function () {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(T.state));
      return true;
    } catch (_) {
      alert('本地保存失败，请检查浏览器存储空间。');
      return false;
    }
  };

  T.emit = function () {
    const saved = T.save();

    if (saved && T.state.room && T.state.room.id) {
      const rooms = readJSON(ROOMS_KEY, {});
      rooms[T.state.room.id] = T.state.room;

      try {
        localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
      } catch (_) {
        alert('房间列表保存失败，请检查浏览器存储空间。');
      }
    }

    document.dispatchEvent(new Event('teamsync:change'));
  };

  T.call = async function (name, data) {
    if (T.adapters && typeof T.adapters[name] === 'function') {
      return await T.adapters[name](data);
    }
    throw new Error('接口尚未接入');
  };

  document.addEventListener('DOMContentLoaded', () => {

    const savedState = readJSON(
      STATE_KEY,
      { room: null, summary: null }
    );

    T.state = savedState && typeof savedState === 'object'
      ? savedState
      : { room: null, summary: null };

    let rooms = readJSON(ROOMS_KEY, {});

    if (!rooms || typeof rooms !== 'object' || Array.isArray(rooms)) {
      rooms = {};
    }

    // 迁移旧版单房间数据，保留卡片、评论和投票。
    if (T.state.room && T.state.room.id) {
      T.state.room = normalizeRoom(
        T.state.room,
        T.state.room.id
      );

      rooms[T.state.room.id] = T.state.room;

      try {
        localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
      } catch (_) {}
    }

    const codeInput = T.el('roomCode');
    const actions = document.querySelector('.room-actions');
    const toolbar = document.querySelector('.room-toolbar');
    const roomInfo = document.querySelector('.room-info');

    if (!codeInput || !actions || !toolbar || !roomInfo) return;

    codeInput.maxLength = 6;
    codeInput.inputMode = 'numeric';
    codeInput.autocomplete = 'off';
    codeInput.placeholder = '输入六位数字房间码';
    codeInput.value = '';

    // 昵称输入框
    let nameInput = T.el('memberName');

    if (!nameInput) {
      nameInput = document.createElement('input');
      nameInput.id = 'memberName';
      nameInput.type = 'text';
      nameInput.placeholder = '你的昵称';
      nameInput.maxLength = 40;
      nameInput.value = '成员 C';
      nameInput.setAttribute('aria-label', '你的昵称');

      actions.prepend(nameInput);
    }

    // 本地演示提示
    if (!T.el('roomModeHint')) {
      const hint = T.text(
        'p',
        '本地演示：房间保存在当前浏览器，可在本浏览器内创建和加入；跨浏览器/设备同步需接入 A 组服务端。'
      );

      hint.id = 'roomModeHint';
      hint.className = 'hint';

      toolbar.insertAdjacentElement('afterend', hint);
    }

    function getNickname() {
      return nameInput.value.trim();
    }

    function ensureMember(room, nickname) {
      let member = room.members.find(
        item => item && item.name === nickname
      );

      if (!member) {
        member = {
          id: makeId(),
          name: nickname,
          online: true
        };

        room.members.push(member);
      } else {
        member.online = true;
      }

      T.state.client_id = member.id;
    }

    function renderRoom() {
      const room = T.state.room;

      roomInfo.replaceChildren(
        T.text(
          'span',
          '房间名称：' + (room ? room.name : '尚未创建')
        ),
        T.text(
          'span',
          '房间码：' + (room ? room.id : '—')
        )
      );

      const members = room ? room.members : [];

      const title = document.querySelector('.member-header h3');
      const online = document.querySelector('.online-text');
      const list = document.querySelector('.member-list');

      if (title) {
        title.textContent = `成员（${members.length}）`;
      }

      if (online) {
        online.textContent =
          `● ${members.filter(member => member.online).length} 人在线（本地）`;
      }

      if (list) {
        list.replaceChildren();

        if (!members.length) {
          list.append(T.text('p', '暂无成员'));
        }

        members.forEach(member => {
          const row = T.text(
            'div',
            `${member.name} · ${member.online ? '在线' : '离线'}`
          );

          row.className = 'member';
          list.append(row);
        });
      }
    }

    function activateRoom(room, nickname) {
      T.state.room = normalizeRoom(room, room.id);
      T.state.summary = null;

      ensureMember(T.state.room, nickname);

      T.emit();
      renderRoom();
    }

    // 创建房间
    function createRoom() {
      const nickname = getNickname();
      const code = codeInput.value.trim();

      if (!nickname) {
        alert('请先输入昵称。');
        nameInput.focus();
        return;
      }

      if (!/^\d{6}$/.test(code)) {
        alert('请在房间码输入框中填写六位数字，作为新房间房间码。');
        codeInput.focus();
        return;
      }

      rooms = readJSON(ROOMS_KEY, {});

      if (rooms[code]) {
        alert('这个房间码已经存在，请换一个六位数字房间码。');
        codeInput.focus();
        return;
      }

      const newRoom = {
        id: code,
        name: '项目讨论室',
        members: [],
        cards: [],
        comments: []
      };

      rooms[code] = newRoom;

      try {
        localStorage.setItem(
          ROOMS_KEY,
          JSON.stringify(rooms)
        );
      } catch (_) {
        alert('创建失败：浏览器本地存储不可用或空间不足。');
        return;
      }

      activateRoom(newRoom, nickname);

      codeInput.value = '';

      alert('房间创建成功！房间码：' + code);
    }

    // 加入房间
    function joinRoom() {
      const nickname = getNickname();
      const code = codeInput.value.trim();

      if (!nickname) {
        alert('请先输入昵称。');
        nameInput.focus();
        return;
      }

      if (!/^\d{6}$/.test(code)) {
        alert('请输入六位数字房间码。');
        return;
      }

      rooms = readJSON(ROOMS_KEY, {});

      const targetRoom = rooms[code];

      if (!targetRoom) {
        alert(
          '本地浏览器中没有找到这个房间。请检查房间码；跨浏览器或跨设备加入需要 A 组服务端接口。'
        );
        return;
      }

      activateRoom(targetRoom, nickname);

      codeInput.value = '';

      alert('已成功加入房间：' + code);
    }

    T.el('createRoomBtn').onclick = createRoom;
    T.el('joinRoomBtn').onclick = joinRoom;

    // 只允许输入数字
    codeInput.addEventListener('input', function () {
      this.value = this.value.replace(/\D/g, '').slice(0, 6);
    });

    codeInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        joinRoom();
      }
    });

    // 恢复上次打开的房间
    if (T.state.room) {
      T.state.room = normalizeRoom(
        T.state.room,
        T.state.room.id
      );

      ensureMember(
        T.state.room,
        getNickname() || '成员 C'
      );

      const registry = readJSON(ROOMS_KEY, {});
      registry[T.state.room.id] = T.state.room;

      try {
        localStorage.setItem(
          ROOMS_KEY,
          JSON.stringify(registry)
        );
      } catch (_) {}

      T.save();
    }

    renderRoom();

    document.addEventListener(
      'teamsync:change',
      renderRoom
    );
  });
})();
