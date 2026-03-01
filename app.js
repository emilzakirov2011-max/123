const state = {
  user: {
    name: 'Zakirov User',
    status: 'В сети',
  },
  chats: [
    {
      id: crypto.randomUUID(),
      title: 'Команда разработки',
      avatar: 'DR',
      online: 12,
      messages: [
        { byMe: false, text: 'Привет! Готовим релиз сегодня?', ts: new Date(Date.now() - 3600_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
        { byMe: true, text: 'Да, уже на финальном тестировании 🚀', ts: new Date(Date.now() - 3400_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ],
    },
    {
      id: crypto.randomUUID(),
      title: 'Семья',
      avatar: 'FM',
      online: 4,
      messages: [{ byMe: false, text: 'Не забудь перезвонить вечером ❤️', ts: '19:05' }],
    },
  ],
  activeChatId: null,
  stats: {
    messagesToday: 0,
    voiceToday: 0,
  },
  recorder: null,
  recorderChunks: [],
  activeStream: null,
  callTimer: null,
};

const els = {
  chatList: document.getElementById('chatList'),
  messages: document.getElementById('messages'),
  chatHeader: document.getElementById('chatHeader'),
  messageInput: document.getElementById('messageInput'),
  sendBtn: document.getElementById('sendBtn'),
  searchInput: document.getElementById('searchInput'),
  newChatBtn: document.getElementById('newChatBtn'),
  audioCallBtn: document.getElementById('audioCallBtn'),
  videoCallBtn: document.getElementById('videoCallBtn'),
  callModal: document.getElementById('callModal'),
  callTitle: document.getElementById('callTitle'),
  callStatus: document.getElementById('callStatus'),
  endCallBtn: document.getElementById('endCallBtn'),
  muteBtn: document.getElementById('muteBtn'),
  localPreview: document.getElementById('localPreview'),
  statMessages: document.getElementById('statMessages'),
  statVoice: document.getElementById('statVoice'),
  userName: document.getElementById('userName'),
  userAvatar: document.getElementById('userAvatar'),
  statusSelect: document.getElementById('statusSelect'),
  recordBtn: document.getElementById('recordBtn'),
  themeToggle: document.getElementById('themeToggle'),
  emojiBtn: document.getElementById('emojiBtn'),
  attachBtn: document.getElementById('attachBtn'),
};

function saveState() {
  localStorage.setItem('zakirovState', JSON.stringify({
    chats: state.chats,
    activeChatId: state.activeChatId,
    stats: state.stats,
    user: state.user,
    theme: document.body.classList.contains('light') ? 'light' : 'dark',
  }));
}

function loadState() {
  const raw = localStorage.getItem('zakirovState');
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (parsed.chats?.length) state.chats = parsed.chats;
    state.activeChatId = parsed.activeChatId || state.chats[0].id;
    state.stats = parsed.stats || state.stats;
    state.user = parsed.user || state.user;
    if (parsed.theme === 'light') document.body.classList.add('light');
  } catch {
    console.warn('Не удалось прочитать сохраненное состояние');
  }
}

function getActiveChat() {
  return state.chats.find((c) => c.id === state.activeChatId) || state.chats[0];
}

function renderChatList(filter = '') {
  els.chatList.innerHTML = '';
  const query = filter.trim().toLowerCase();
  const filtered = state.chats.filter((chat) => chat.title.toLowerCase().includes(query));

  for (const chat of filtered) {
    const li = document.createElement('li');
    li.className = `chat-item ${chat.id === state.activeChatId ? 'active' : ''}`;
    li.innerHTML = `
      <div class="avatar">${chat.avatar}</div>
      <div>
        <strong>${chat.title}</strong>
        <div class="muted">${chat.messages.at(-1)?.text || 'Нет сообщений'}</div>
      </div>
      <small>${chat.online}</small>
    `;
    li.addEventListener('click', () => {
      state.activeChatId = chat.id;
      renderAll();
      saveState();
    });
    els.chatList.append(li);
  }
}

function renderHeader() {
  const chat = getActiveChat();
  els.chatHeader.innerHTML = `
    <div style="display:flex;gap:10px;align-items:center;">
      <div class="avatar">${chat.avatar}</div>
      <div>
        <strong>${chat.title}</strong>
        <div style="color:var(--muted);font-size:0.84rem;">Участников онлайн: ${chat.online}</div>
      </div>
    </div>
    <div style="display:flex;gap:8px;">
      <button class="icon-btn" id="headerAudio">📞</button>
      <button class="icon-btn" id="headerVideo">🎥</button>
    </div>
  `;

  document.getElementById('headerAudio').onclick = () => startCall('audio');
  document.getElementById('headerVideo').onclick = () => startCall('video');
}

function renderMessages() {
  const chat = getActiveChat();
  els.messages.innerHTML = '';

  for (const msg of chat.messages) {
    const div = document.createElement('article');
    div.className = `message ${msg.byMe ? 'me' : ''}`;
    if (msg.type === 'voice') {
      div.innerHTML = `
        <div>🎙️ Голосовое сообщение</div>
        <audio controls src="${msg.audio}"></audio>
        <span class="meta">${msg.ts}</span>
      `;
    } else {
      div.innerHTML = `${msg.text}<span class="meta">${msg.ts}</span>`;
    }
    els.messages.append(div);
  }

  els.messages.scrollTop = els.messages.scrollHeight;
}

function renderStats() {
  els.statMessages.textContent = state.stats.messagesToday;
  els.statVoice.textContent = state.stats.voiceToday;
  els.userName.textContent = state.user.name;
  els.userAvatar.textContent = state.user.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  els.statusSelect.value = state.user.status;
}

function renderAll() {
  renderChatList(els.searchInput.value);
  renderHeader();
  renderMessages();
  renderStats();
}

function sendTextMessage(text) {
  if (!text.trim()) return;
  const chat = getActiveChat();
  chat.messages.push({
    byMe: true,
    text,
    ts: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });

  state.stats.messagesToday += 1;

  setTimeout(() => {
    chat.messages.push({
      byMe: false,
      text: autoReply(text),
      ts: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    renderAll();
    saveState();
  }, 700);

  renderAll();
  saveState();
}

function autoReply(text) {
  const bank = [
    'Отличная идея! 👍',
    'Принято, добавлю в план.',
    `Уточни, пожалуйста: "${text.slice(0, 30)}"?`,
    'Супер, ZAKirov уже в деле 😎',
  ];
  return bank[Math.floor(Math.random() * bank.length)];
}

function addNewChat() {
  const title = prompt('Название нового чата:');
  if (!title) return;
  const avatar = title.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  const chat = {
    id: crypto.randomUUID(),
    title,
    avatar,
    online: Math.floor(Math.random() * 14) + 1,
    messages: [{ byMe: false, text: `Добро пожаловать в чат «${title}»`, ts: 'сейчас' }],
  };

  state.chats.unshift(chat);
  state.activeChatId = chat.id;
  renderAll();
  saveState();
}

async function startCall(mode) {
  try {
    const constraints = mode === 'video' ? { audio: true, video: true } : { audio: true, video: false };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    state.activeStream = stream;

    els.callTitle.textContent = mode === 'video' ? 'Видео звонок' : 'Аудио звонок';
    els.callStatus.textContent = 'Соединение установлено · 00:00';
    els.callModal.classList.remove('hidden');

    els.localPreview.srcObject = mode === 'video' ? stream : null;
    els.localPreview.style.display = mode === 'video' ? 'block' : 'none';

    let sec = 0;
    state.callTimer = setInterval(() => {
      sec += 1;
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      els.callStatus.textContent = `Соединение установлено · ${mm}:${ss}`;
    }, 1000);
  } catch {
    alert('Не удалось получить доступ к микрофону/камере.');
  }
}

function endCall() {
  if (state.callTimer) clearInterval(state.callTimer);
  if (state.activeStream) {
    state.activeStream.getTracks().forEach((t) => t.stop());
  }
  els.callModal.classList.add('hidden');
  els.localPreview.srcObject = null;
  state.activeStream = null;
}

async function toggleVoiceRecording() {
  if (state.recorder && state.recorder.state === 'recording') {
    state.recorder.stop();
    els.recordBtn.textContent = '🎙️';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    state.recorder = recorder;
    state.recorderChunks = [];

    recorder.ondataavailable = (e) => state.recorderChunks.push(e.data);
    recorder.onstop = () => {
      const blob = new Blob(state.recorderChunks, { type: 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const chat = getActiveChat();
      chat.messages.push({
        byMe: true,
        type: 'voice',
        audio: url,
        ts: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      state.stats.voiceToday += 1;
      state.stats.messagesToday += 1;
      stream.getTracks().forEach((t) => t.stop());
      renderAll();
      saveState();
    };

    recorder.start();
    els.recordBtn.textContent = '⏹️';
  } catch {
    alert('Не удалось начать запись голосового сообщения.');
  }
}

function setupEvents() {
  els.sendBtn.addEventListener('click', () => {
    sendTextMessage(els.messageInput.value);
    els.messageInput.value = '';
  });

  els.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      sendTextMessage(els.messageInput.value);
      els.messageInput.value = '';
    }
  });

  els.searchInput.addEventListener('input', () => renderChatList(els.searchInput.value));
  els.newChatBtn.addEventListener('click', addNewChat);

  els.audioCallBtn.addEventListener('click', () => startCall('audio'));
  els.videoCallBtn.addEventListener('click', () => startCall('video'));
  els.endCallBtn.addEventListener('click', endCall);

  els.muteBtn.addEventListener('click', () => {
    if (!state.activeStream) return;
    const track = state.activeStream.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    els.muteBtn.textContent = track.enabled ? '🔇 Микрофон' : '🔊 Включить звук';
  });

  els.recordBtn.addEventListener('click', toggleVoiceRecording);

  els.themeToggle.addEventListener('click', () => {
    document.body.classList.toggle('light');
    els.themeToggle.textContent = document.body.classList.contains('light') ? '☀️' : '🌙';
    saveState();
  });

  els.statusSelect.addEventListener('change', () => {
    state.user.status = els.statusSelect.value;
    saveState();
  });

  els.emojiBtn.addEventListener('click', () => {
    els.messageInput.value += ' 😊🔥🎯';
    els.messageInput.focus();
  });

  els.attachBtn.addEventListener('click', () => {
    const fakeFile = `Файл_${Math.floor(Math.random() * 1000)}.png`;
    sendTextMessage(`📎 Отправлен файл: ${fakeFile}`);
  });
}

function init() {
  loadState();
  if (!state.activeChatId && state.chats.length) {
    state.activeChatId = state.chats[0].id;
  }
  renderAll();
  setupEvents();
}

init();
