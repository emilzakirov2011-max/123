const state = {
  token: localStorage.getItem('zak_token') || '',
  me: null,
  chats: [],
  activeChatId: null,
  messageTimer: null,
  chatTimer: null,
  presenceTimer: null,
};

const el = {
  authView: document.getElementById('authView'),
  appView: document.getElementById('appView'),
  tabs: [...document.querySelectorAll('.tab')],
  loginForm: document.getElementById('loginForm'),
  registerForm: document.getElementById('registerForm'),
  authError: document.getElementById('authError'),
  loginEmail: document.getElementById('loginEmail'),
  loginPassword: document.getElementById('loginPassword'),
  regName: document.getElementById('regName'),
  regUsername: document.getElementById('regUsername'),
  regEmail: document.getElementById('regEmail'),
  regPassword: document.getElementById('regPassword'),
  meLine: document.getElementById('meLine'),
  logoutBtn: document.getElementById('logoutBtn'),
  contactSearch: document.getElementById('contactSearch'),
  searchResults: document.getElementById('searchResults'),
  chatList: document.getElementById('chatList'),
  chatHead: document.getElementById('chatHead'),
  messages: document.getElementById('messages'),
  messageInput: document.getElementById('messageInput'),
  sendBtn: document.getElementById('sendBtn'),
};

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Ошибка запроса');
  return data;
}

function switchTab(tab) {
  el.tabs.forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  el.loginForm.classList.toggle('active', tab === 'login');
  el.registerForm.classList.toggle('active', tab === 'register');
  el.authError.textContent = '';
}

function showApp() {
  el.authView.classList.add('hidden');
  el.appView.classList.remove('hidden');
}

function showAuth() {
  el.authView.classList.remove('hidden');
  el.appView.classList.add('hidden');
}

async function login(email, password) {
  const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  state.token = data.token;
  state.me = data.me;
  localStorage.setItem('zak_token', state.token);
}

async function register(payload) {
  await api('/api/register', { method: 'POST', body: JSON.stringify(payload) });
}

function renderMe() {
  el.meLine.textContent = `${state.me.name} · @${state.me.username}`;
}

function statusBadge(status, typing) {
  if (typing) return '<span class="badge typing">печатает...</span>';
  if (status === 'в сети') return '<span class="badge">в сети</span>';
  if (status === 'был недавно') return '<span class="badge recent">был недавно</span>';
  return '<span class="badge recent">не в сети</span>';
}

function renderChats() {
  el.chatList.innerHTML = '';
  state.chats.forEach((chat) => {
    const li = document.createElement('li');
    li.className = `chat-item ${chat.id === state.activeChatId ? 'active' : ''}`;
    li.innerHTML = `<div><strong>${chat.user.name}</strong><div class="muted">@${chat.user.username} · ${chat.lastMessage || 'Сообщений пока нет'}</div></div>${statusBadge(chat.user.status, chat.typing)}`;
    li.onclick = async () => {
      state.activeChatId = chat.id;
      await loadMessages();
      renderChats();
    };
    el.chatList.append(li);
  });
}

function fmt(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function loadChats() {
  const data = await api('/api/chats');
  state.chats = data.chats;
  if (!state.activeChatId && state.chats.length) state.activeChatId = state.chats[0].id;
  renderChats();
}

async function loadMessages() {
  if (!state.activeChatId) {
    el.messages.innerHTML = '';
    el.chatHead.textContent = 'Выберите контакт';
    return;
  }
  const data = await api(`/api/chats/${state.activeChatId}/messages`);
  el.chatHead.innerHTML = `<div><strong>${data.other.name}</strong> <span class="muted">@${data.other.username}</span></div>${statusBadge(data.other.status, data.typing)}`;
  el.messages.innerHTML = '';
  data.messages.forEach((m) => {
    const d = document.createElement('article');
    d.className = `msg ${m.me ? 'me' : ''}`;
    d.innerHTML = `${m.text}<span class="meta">${fmt(m.ts)}</span>`;
    el.messages.append(d);
  });
  el.messages.scrollTop = el.messages.scrollHeight;
}

async function sendMessage() {
  if (!state.activeChatId) return;
  const text = el.messageInput.value.trim();
  if (!text) return;
  el.messageInput.value = '';
  await api(`/api/chats/${state.activeChatId}/messages`, { method: 'POST', body: JSON.stringify({ text }) });
  await loadChats();
  await loadMessages();
}

let typingTimeout;
async function sendTyping(active) {
  if (!state.activeChatId) return;
  try {
    await api(`/api/chats/${state.activeChatId}/typing`, { method: 'POST', body: JSON.stringify({ typing: active }) });
  } catch {}
}

async function searchUsers() {
  const q = el.contactSearch.value.trim();
  if (!q) {
    el.searchResults.innerHTML = '';
    return;
  }
  const data = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
  el.searchResults.innerHTML = '';
  data.users.forEach((u) => {
    const li = document.createElement('li');
    li.className = 'user-item';
    li.innerHTML = `<div><strong>${u.name}</strong><div class="muted">@${u.username}</div></div>${statusBadge(u.status, false)}`;
    li.onclick = async () => {
      const r = await api('/api/chats/start', { method: 'POST', body: JSON.stringify({ username: u.username }) });
      state.activeChatId = r.chatId;
      el.searchResults.innerHTML = '';
      el.contactSearch.value = '';
      await loadChats();
      await loadMessages();
    };
    el.searchResults.append(li);
  });
}

async function heartbeat() {
  if (!state.token) return;
  try { await api('/api/presence', { method: 'POST', body: '{}' }); } catch {}
}

async function setupAuthorized() {
  showApp();
  renderMe();
  await loadChats();
  await loadMessages();

  clearInterval(state.chatTimer);
  clearInterval(state.messageTimer);
  clearInterval(state.presenceTimer);

  state.chatTimer = setInterval(loadChats, 2500);
  state.messageTimer = setInterval(loadMessages, 1800);
  state.presenceTimer = setInterval(heartbeat, 12000);
  heartbeat();
}

function bindEvents() {
  el.tabs.forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  el.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await login(el.loginEmail.value.trim(), el.loginPassword.value);
      await setupAuthorized();
    } catch (err) {
      el.authError.textContent = err.message;
    }
  });

  el.registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await register({
        name: el.regName.value.trim(),
        username: el.regUsername.value.trim().replace(/^@+/, ''),
        email: el.regEmail.value.trim(),
        password: el.regPassword.value,
      });
      switchTab('login');
      el.authError.textContent = 'Регистрация успешна. Теперь войдите.';
    } catch (err) {
      el.authError.textContent = err.message;
    }
  });

  el.logoutBtn.addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST', body: '{}' }); } catch {}
    state.token = '';
    state.me = null;
    localStorage.removeItem('zak_token');
    clearInterval(state.chatTimer);
    clearInterval(state.messageTimer);
    clearInterval(state.presenceTimer);
    showAuth();
  });

  el.sendBtn.addEventListener('click', sendMessage);
  el.messageInput.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      await sendMessage();
      await sendTyping(false);
      return;
    }
    sendTyping(true);
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => sendTyping(false), 1200);
  });

  el.contactSearch.addEventListener('input', () => {
    searchUsers().catch((e) => { el.authError.textContent = e.message; });
  });
}

async function bootstrap() {
  bindEvents();
  if (!state.token) return;
  try {
    const meData = await api('/api/me');
    state.me = meData.me;
    await setupAuthorized();
  } catch {
    localStorage.removeItem('zak_token');
    state.token = '';
  }
}

bootstrap();
