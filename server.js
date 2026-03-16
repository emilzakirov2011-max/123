const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function hashPassword(password) {
  return crypto.createHash('sha256').update(String(password)).digest('hex');
}

function readDb() {
  if (!fs.existsSync(DB_FILE)) {
    const adminEmail = process.env.ZAKMESS_ADMIN_EMAIL || 'admin@zakmess.local';
    const adminPassword = process.env.ZAKMESS_ADMIN_PASSWORD || 'admin123';
    const initial = {
      users: [
        {
          id: crypto.randomUUID(),
          email: adminEmail,
          passwordHash: hashPassword(adminPassword),
          role: 'admin',
          profile: { fullName: 'Administrator', username: '@admin', phone: '', avatar: '' },
          contacts: [],
          createdAt: new Date().toISOString()
        }
      ],
      groups: [],
      messages: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function writeDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const sessions = new Map();

function createSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, userId);
  return token;
}

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const userId = sessions.get(token);
  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return res.status(401).json({ error: 'Invalid session' });
  req.user = user;
  req.db = db;
  req.token = token;
  next();
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    profile: user.profile || { fullName: '', username: '', phone: '', avatar: '' }
  };
}

function directChatId(a, b) {
  return [a, b].sort().join(':');
}

app.use(express.json({ limit: '10mb' }));
app.use(express.static('public'));

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const db = readDb();
  const user = db.users.find((u) => u.email.toLowerCase() === String(email || '').toLowerCase());
  if (!user || user.passwordHash !== hashPassword(password)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = createSession(user.id);
  const needsProfile = !user.profile?.fullName || !user.profile?.username;
  return res.json({ token, user: publicUser(user), needsProfile });
});

app.get('/api/me', authMiddleware, (req, res) => {
  res.json({ user: publicUser(req.user), contacts: req.user.contacts || [] });
});

app.put('/api/me/profile', authMiddleware, (req, res) => {
  const { fullName, username, phone, avatar } = req.body || {};
  if (!fullName || !username || !String(username).startsWith('@')) {
    return res.status(400).json({ error: 'fullName and username (@...) are required' });
  }

  const uname = String(username).trim().toLowerCase();
  const exists = req.db.users.find((u) => u.id !== req.user.id && (u.profile?.username || '').toLowerCase() === uname);
  if (exists) return res.status(409).json({ error: 'Username already used' });

  const user = req.db.users.find((u) => u.id === req.user.id);
  user.profile = {
    fullName: String(fullName).trim(),
    username: uname,
    phone: String(phone || '').trim(),
    avatar: typeof avatar === 'string' ? avatar.slice(0, 800000) : ''
  };
  writeDb(req.db);
  res.json({ user: publicUser(user) });
});

app.get('/api/users/search', authMiddleware, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q.startsWith('@')) return res.json({ results: [] });
  const results = req.db.users
    .filter((u) => u.id !== req.user.id && (u.profile?.username || '').toLowerCase().includes(q))
    .slice(0, 20)
    .map(publicUser);
  res.json({ results });
});

app.post('/api/contacts', authMiddleware, (req, res) => {
  const { userId } = req.body || {};
  const target = req.db.users.find((u) => u.id === userId);
  if (!target || target.id === req.user.id) return res.status(404).json({ error: 'User not found' });

  const user = req.db.users.find((u) => u.id === req.user.id);
  user.contacts = user.contacts || [];
  if (!user.contacts.includes(target.id)) user.contacts.push(target.id);

  const mirror = req.db.users.find((u) => u.id === target.id);
  mirror.contacts = mirror.contacts || [];
  if (!mirror.contacts.includes(user.id)) mirror.contacts.push(user.id);

  writeDb(req.db);
  res.json({ ok: true });
});

app.get('/api/contacts', authMiddleware, (req, res) => {
  const contacts = (req.user.contacts || [])
    .map((id) => req.db.users.find((u) => u.id === id))
    .filter(Boolean)
    .map(publicUser);
  res.json({ contacts });
});

app.post('/api/groups', authMiddleware, (req, res) => {
  const { name, memberIds } = req.body || {};
  if (!name || !Array.isArray(memberIds)) return res.status(400).json({ error: 'name and memberIds required' });

  const allowed = new Set([req.user.id, ...(req.user.contacts || [])]);
  const members = Array.from(new Set([req.user.id, ...memberIds.filter((id) => allowed.has(id))]));
  const group = {
    id: crypto.randomUUID(),
    name: String(name).slice(0, 80),
    ownerId: req.user.id,
    members,
    createdAt: new Date().toISOString()
  };
  req.db.groups.push(group);
  writeDb(req.db);
  res.json({ group });
});

app.get('/api/groups', authMiddleware, (req, res) => {
  const groups = req.db.groups.filter((g) => g.members.includes(req.user.id));
  res.json({ groups });
});

app.get('/api/chats/:type/:id/messages', authMiddleware, (req, res) => {
  const { type, id } = req.params;
  let chatId = id;
  if (type === 'direct') {
    const target = req.db.users.find((u) => u.id === id);
    if (!target) return res.status(404).json({ error: 'Chat not found' });
    chatId = directChatId(req.user.id, id);
  }
  if (type === 'group') {
    const group = req.db.groups.find((g) => g.id === id && g.members.includes(req.user.id));
    if (!group) return res.status(404).json({ error: 'Group not found' });
  }

  const messages = req.db.messages
    .filter((m) => m.chatType === type && m.chatId === chatId)
    .slice(-200)
    .map((m) => ({ ...m, sender: publicUser(req.db.users.find((u) => u.id === m.senderId) || { id: '', email: '', role: 'user', profile: {} }) }));
  res.json({ messages });
});

app.post('/api/admin/users', authMiddleware, adminOnly, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });
  const exists = req.db.users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  if (exists) return res.status(409).json({ error: 'Email already exists' });

  const user = {
    id: crypto.randomUUID(),
    email: String(email).trim(),
    passwordHash: hashPassword(password),
    role: 'user',
    profile: { fullName: '', username: '', phone: '', avatar: '' },
    contacts: [],
    createdAt: new Date().toISOString()
  };
  req.db.users.push(user);
  writeDb(req.db);
  res.json({ user: publicUser(user) });
});

app.get('/api/admin/users', authMiddleware, adminOnly, (req, res) => {
  res.json({ users: req.db.users.map(publicUser) });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const userId = sessions.get(token);
  if (!userId) return next(new Error('unauthorized'));
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return next(new Error('unauthorized'));
  socket.userId = userId;
  socket.join(`user:${userId}`);
  db.groups.filter((g) => g.members.includes(userId)).forEach((g) => socket.join(`group:${g.id}`));
  next();
});

io.on('connection', (socket) => {
  socket.on('call:signal', (payload) => {
    const db = readDb();
    const sender = db.users.find((u) => u.id === socket.userId);
    if (!sender) return;
    const toUserId = payload?.toUserId;
    if (!toUserId) return;
    io.to(`user:${toUserId}`).emit('call:signal', {
      ...payload,
      fromUserId: socket.userId,
      fromName: sender.profile?.fullName || sender.profile?.username || sender.email
    });
  });

  socket.on('chat:send', (payload) => {
    const db = readDb();
    const sender = db.users.find((u) => u.id === socket.userId);
    if (!sender) return;

    const text = String(payload?.text || '').trim().slice(0, 2000);
    const audioData = typeof payload?.audioData === 'string' ? payload.audioData : '';
    if (!text && !audioData) return;

    let chatId = '';
    let room = '';

    if (payload.chatType === 'direct') {
      const target = db.users.find((u) => u.id === payload.chatId);
      if (!target) return;
      chatId = directChatId(socket.userId, target.id);
      room = `user:${target.id}`;
    } else if (payload.chatType === 'group') {
      const group = db.groups.find((g) => g.id === payload.chatId && g.members.includes(socket.userId));
      if (!group) return;
      chatId = group.id;
      room = `group:${group.id}`;
    } else {
      return;
    }

    const message = {
      id: crypto.randomUUID(),
      chatType: payload.chatType,
      chatId,
      senderId: socket.userId,
      text,
      audioData,
      at: new Date().toISOString()
    };
    db.messages.push(message);
    writeDb(db);

    const eventPayload = { ...message, sender: publicUser(sender), targetChatId: payload.chatId };
    socket.emit('chat:new', eventPayload);
    socket.to(room).emit('chat:new', eventPayload);
  });
});

server.listen(PORT, () => {
  console.log(`ZakMess listening on http://localhost:${PORT}`);
});
