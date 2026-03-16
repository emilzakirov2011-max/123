let token = '';
let me;
let contacts = [];
let groups = [];
let currentChat = null;
let socket;
let peer;
let localStream;
let mediaRecorder;
let chunks = [];

const $ = (id) => document.getElementById(id);

$('continueBtn').onclick = () => {
  $('welcome').classList.add('hidden');
  $('login').classList.remove('hidden');
};

$('loginBtn').onclick = login;
$('saveProfileBtn').onclick = saveProfile;
$('searchBtn').onclick = searchUsers;
$('createGroupBtn').onclick = createGroup;
$('sendBtn').onclick = () => sendMessage({ text: $('messageInput').value.trim() });
$('emojiBtn').onclick = () => $('emojiPicker').classList.toggle('hidden');
$('emojiPicker').querySelectorAll('button').forEach((b) => (b.onclick = () => ($('messageInput').value += b.textContent)));
$('voiceBtn').onclick = toggleVoice;
$('audioCallBtn').onclick = () => startCall(false);
$('videoCallBtn').onclick = () => startCall(true);
$('hangupBtn').onclick = endCall;

async function login() {
  $('loginError').textContent = '';
  const email = $('email').value;
  const password = $('password').value;
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (!res.ok) {
    $('loginError').textContent = data.error || 'Ошибка входа';
    return;
  }
  token = data.token;
  me = data.user;

  if (data.needsProfile) {
    $('login').classList.add('hidden');
    $('profileSetup').classList.remove('hidden');
    return;
  }
  await enterApp();
}

async function saveProfile() {
  $('profileError').textContent = '';
  const avatarFile = $('avatar').files[0];
  const avatar = avatarFile ? await fileToDataUrl(avatarFile) : '';
  const payload = {
    fullName: $('fullName').value.trim(),
    username: $('username').value.trim(),
    phone: $('phone').value.trim(),
    avatar
  };
  const res = await fetch('/api/me/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    $('profileError').textContent = data.error || 'Ошибка сохранения';
    return;
  }
  me = data.user;
  await enterApp();
}

async function enterApp() {
  $('welcome').classList.add('hidden');
  $('login').classList.add('hidden');
  $('profileSetup').classList.add('hidden');
  $('app').classList.remove('hidden');

  const [meRes, contactsRes, groupsRes] = await Promise.all([
    fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } }),
    fetch('/api/contacts', { headers: { Authorization: `Bearer ${token}` } }),
    fetch('/api/groups', { headers: { Authorization: `Bearer ${token}` } })
  ]);
  me = (await meRes.json()).user;
  contacts = (await contactsRes.json()).contacts;
  groups = (await groupsRes.json()).groups;

  renderSidebar();
  connectSocket();
}

function renderSidebar() {
  $('meAvatar').src = me.profile.avatar || 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="120" height="120"%3E%3Crect width="100%25" height="100%25" fill="%23111827"/%3E%3Ctext x="50%25" y="54%25" fill="%2394a3b8" text-anchor="middle" font-size="24"%3EAvatar%3C/text%3E%3C/svg%3E';
  $('meInfo').innerHTML = `<b>${me.profile.fullName}</b><div>${me.profile.username}</div><div>${me.email}</div>`;

  $('contacts').innerHTML = contacts
    .map((c) => `<button class="chat-item" data-type="direct" data-id="${c.id}">${c.profile.fullName || c.email} ${c.profile.username || ''}</button>`)
    .join('');
  $('groups').innerHTML = groups
    .map((g) => `<button class="chat-item" data-type="group" data-id="${g.id}">👥 ${g.name}</button>`)
    .join('');

  document.querySelectorAll('.chat-item').forEach((b) => {
    b.onclick = () => openChat(b.dataset.type, b.dataset.id, b.textContent);
  });

  $('groupMembers').innerHTML = contacts
    .map((c) => `<label><input type="checkbox" value="${c.id}"/> ${c.profile.fullName || c.email}</label>`)
    .join('');
}

async function searchUsers() {
  const q = $('searchUser').value.trim();
  const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json();
  $('searchResults').innerHTML = data.results
    .map((u) => `<div class="row">${u.profile.fullName || u.email} ${u.profile.username} <button data-id="${u.id}">Добавить</button></div>`)
    .join('');
  $('searchResults').querySelectorAll('button').forEach((b) => {
    b.onclick = async () => {
      await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ userId: b.dataset.id })
      });
      const cRes = await fetch('/api/contacts', { headers: { Authorization: `Bearer ${token}` } });
      contacts = (await cRes.json()).contacts;
      renderSidebar();
    };
  });
}

async function createGroup() {
  const name = $('groupName').value.trim();
  const memberIds = Array.from($('groupMembers').querySelectorAll('input:checked')).map((i) => i.value);
  const res = await fetch('/api/groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name, memberIds })
  });
  if (!res.ok) return;
  const gRes = await fetch('/api/groups', { headers: { Authorization: `Bearer ${token}` } });
  groups = (await gRes.json()).groups;
  renderSidebar();
}

async function openChat(type, id, title) {
  currentChat = { type, id };
  $('chatTitle').textContent = title;
  const res = await fetch(`/api/chats/${type}/${id}/messages`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json();
  $('messages').innerHTML = data.messages.map(renderMessage).join('');
}

function renderMessage(m) {
  const sender = m.sender?.profile?.fullName || m.sender?.profile?.username || 'User';
  const body = m.audioData ? `<audio controls src="${m.audioData}"></audio>` : escapeHtml(m.text);
  return `<div class="msg"><b>${escapeHtml(sender)}</b>: ${body}<small>${new Date(m.at).toLocaleString()}</small></div>`;
}

function connectSocket() {
  socket = io({ auth: { token } });
  socket.on('chat:new', (m) => {
    const relevant = currentChat && m.chatType === currentChat.type && m.targetChatId === currentChat.id;
    if (relevant) {
      $('messages').insertAdjacentHTML('beforeend', renderMessage(m));
      $('messages').scrollTop = $('messages').scrollHeight;
    }
  });

  socket.on('connect_error', () => alert('Ошибка real-time соединения'));

  socket.on('call:signal', async (payload) => {
    if (payload.type === 'offer') {
      await setupMedia(payload.withVideo);
      setupPeer();
      await peer.setRemoteDescription(new RTCSessionDescription(payload.offer));
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      socket.emit('call:signal', { type: 'answer', answer, toUserId: payload.fromUserId });
    }
    if (payload.type === 'answer' && peer) await peer.setRemoteDescription(new RTCSessionDescription(payload.answer));
    if (payload.type === 'candidate' && peer) await peer.addIceCandidate(new RTCIceCandidate(payload.candidate));
  });
}

async function sendMessage({ text = '', audioData = '' }) {
  if (!currentChat || (!text && !audioData)) return;
  socket.emit('chat:send', { chatType: currentChat.type, chatId: currentChat.id, text, audioData });
  $('messageInput').value = '';
}

async function toggleVoice() {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
    mediaRecorder.onstop = async () => {
      const blob = new Blob(chunks, { type: 'audio/webm' });
      const dataUrl = await fileToDataUrl(blob);
      await sendMessage({ audioData: dataUrl });
      stream.getTracks().forEach((t) => t.stop());
    };
    mediaRecorder.start();
    $('voiceBtn').textContent = '⏹';
  } else {
    mediaRecorder.stop();
    $('voiceBtn').textContent = '🎤';
  }
}

async function startCall(withVideo) {
  if (!currentChat || currentChat.type !== 'direct') return alert('Звонки доступны только в личном чате');
  await setupMedia(withVideo);
  setupPeer();
  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer);
  socket.emit('call:signal', { type: 'offer', offer, withVideo, toUserId: currentChat.id });
}

async function setupMedia(withVideo) {
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo });
  $('localVideo').srcObject = localStream;
}

function setupPeer() {
  peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  localStream.getTracks().forEach((track) => peer.addTrack(track, localStream));
  peer.ontrack = (e) => ($('remoteVideo').srcObject = e.streams[0]);
  peer.onicecandidate = (e) => {
    if (e.candidate && currentChat?.id) {
      socket.emit('call:signal', { type: 'candidate', candidate: e.candidate, toUserId: currentChat.id });
    }
  };
}

function endCall() {
  if (peer) peer.close();
  peer = null;
  if (localStream) localStream.getTracks().forEach((t) => t.stop());
  localStream = null;
  $('localVideo').srcObject = null;
  $('remoteVideo').srcObject = null;
}

function fileToDataUrl(fileOrBlob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(fileOrBlob);
  });
}

function escapeHtml(v = '') {
  return String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js'));
