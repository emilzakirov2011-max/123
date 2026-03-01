const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8000;
const DB_PATH = path.join(__dirname, 'db.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function now() { return Date.now(); }
function id() { return crypto.randomUUID(); }
function hash(password) { return crypto.createHash('sha256').update(password).digest('hex'); }

function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = { users: [], sessions: [], chats: [] };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function json(res, code, payload) {
  res.writeHead(code, { 'Content-Type': MIME['.json'] });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(e); }
    });
  });
}

function authUser(req, db) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return null;
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return null;
  session.lastActive = now();
  const user = db.users.find((u) => u.id === session.userId);
  if (user) user.lastSeen = now();
  return user;
}

function statusFor(user) {
  const diff = now() - (user.lastSeen || 0);
  if (diff < 40_000) return 'в сети';
  if (diff < 10 * 60_000) return 'был недавно';
  return 'не в сети';
}

function safeUser(u) {
  return { id: u.id, username: u.username, name: u.name, status: statusFor(u) };
}

function ensureChat(db, aId, bId) {
  let chat = db.chats.find((c) => c.members.includes(aId) && c.members.includes(bId));
  if (!chat) {
    chat = { id: id(), members: [aId, bId], messages: [], typing: {} };
    db.chats.push(chat);
  }
  return chat;
}

function listChats(db, me) {
  return db.chats
    .filter((c) => c.members.includes(me.id))
    .map((chat) => {
      const otherId = chat.members.find((m) => m !== me.id);
      const other = db.users.find((u) => u.id === otherId);
      const last = chat.messages.at(-1);
      const typingAt = chat.typing?.[otherId] || 0;
      const typing = now() - typingAt < 5000;
      return {
        id: chat.id,
        user: safeUser(other),
        lastMessage: last ? last.text : '',
        lastTime: last ? last.ts : 0,
        typing,
      };
    })
    .sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
}

function listMessages(db, me, chatId) {
  const chat = db.chats.find((c) => c.id === chatId && c.members.includes(me.id));
  if (!chat) return null;
  const otherId = chat.members.find((m) => m !== me.id);
  const other = db.users.find((u) => u.id === otherId);
  return {
    chatId: chat.id,
    other: safeUser(other),
    typing: now() - (chat.typing?.[otherId] || 0) < 5000,
    messages: chat.messages.map((m) => ({ ...m, me: m.senderId === me.id })),
  };
}

const server = http.createServer(async (req, res) => {
  const db = readDb();
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/register' && req.method === 'POST') {
      const { email, password, username, name } = await parseBody(req);
      if (!email || !password || !username || !name) return json(res, 400, { error: 'Заполните все поля' });
      if (db.users.find((u) => u.email === email)) return json(res, 409, { error: 'Email уже занят' });
      if (db.users.find((u) => u.username.toLowerCase() === username.toLowerCase())) return json(res, 409, { error: 'Юзернейм уже занят' });

      db.users.push({
        id: id(),
        email,
        username: username.replace(/^@+/, ''),
        name,
        passwordHash: hash(password),
        lastSeen: now(),
      });
      writeDb(db);
      return json(res, 201, { ok: true });
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      const { email, password } = await parseBody(req);
      const user = db.users.find((u) => u.email === email && u.passwordHash === hash(password));
      if (!user) return json(res, 401, { error: 'Неверный email или пароль' });
      const token = crypto.randomBytes(24).toString('hex');
      db.sessions = db.sessions.filter((s) => s.userId !== user.id);
      db.sessions.push({ token, userId: user.id, lastActive: now() });
      user.lastSeen = now();
      writeDb(db);
      return json(res, 200, { token, me: safeUser(user) });
    }

    if (pathname === '/api/me' && req.method === 'GET') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      writeDb(db);
      return json(res, 200, { me: safeUser(me) });
    }

    if (pathname === '/api/presence' && req.method === 'POST') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      writeDb(db);
      return json(res, 200, { ok: true });
    }

    if (pathname === '/api/users/search' && req.method === 'GET') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const users = db.users
        .filter((u) => u.id !== me.id && u.username.toLowerCase().includes(q))
        .slice(0, 20)
        .map(safeUser);
      writeDb(db);
      return json(res, 200, { users });
    }

    if (pathname === '/api/chats/start' && req.method === 'POST') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      const { username } = await parseBody(req);
      const target = db.users.find((u) => u.username.toLowerCase() === String(username || '').replace(/^@+/, '').toLowerCase());
      if (!target) return json(res, 404, { error: 'Пользователь не найден' });
      const chat = ensureChat(db, me.id, target.id);
      writeDb(db);
      return json(res, 200, { chatId: chat.id });
    }

    if (pathname === '/api/chats' && req.method === 'GET') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      const chats = listChats(db, me);
      writeDb(db);
      return json(res, 200, { chats });
    }

    const msgMatch = pathname.match(/^\/api\/chats\/([\w-]+)\/messages$/);
    if (msgMatch && req.method === 'GET') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      const payload = listMessages(db, me, msgMatch[1]);
      if (!payload) return json(res, 404, { error: 'Чат не найден' });
      writeDb(db);
      return json(res, 200, payload);
    }

    if (msgMatch && req.method === 'POST') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      const chat = db.chats.find((c) => c.id === msgMatch[1] && c.members.includes(me.id));
      if (!chat) return json(res, 404, { error: 'Чат не найден' });
      const { text } = await parseBody(req);
      if (!text || !String(text).trim()) return json(res, 400, { error: 'Пустое сообщение' });
      chat.messages.push({ id: id(), senderId: me.id, text: String(text).slice(0, 4000), ts: now() });
      writeDb(db);
      return json(res, 201, { ok: true });
    }

    const typingMatch = pathname.match(/^\/api\/chats\/([\w-]+)\/typing$/);
    if (typingMatch && req.method === 'POST') {
      const me = authUser(req, db);
      if (!me) return json(res, 401, { error: 'Не авторизован' });
      const chat = db.chats.find((c) => c.id === typingMatch[1] && c.members.includes(me.id));
      if (!chat) return json(res, 404, { error: 'Чат не найден' });
      const { typing } = await parseBody(req);
      if (!chat.typing) chat.typing = {};
      chat.typing[me.id] = typing ? now() : 0;
      writeDb(db);
      return json(res, 200, { ok: true });
    }

    if (pathname === '/api/logout' && req.method === 'POST') {
      const token = req.headers.authorization?.replace('Bearer ', '');
      if (token) {
        db.sessions = db.sessions.filter((s) => s.token !== token);
        writeDb(db);
      }
      return json(res, 200, { ok: true });
    }

    const filePath = pathname === '/' ? '/index.html' : pathname;
    const abs = path.join(__dirname, filePath);
    if (!abs.startsWith(__dirname) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404); res.end('Not Found'); return;
    }
    const ext = path.extname(abs);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(abs).pipe(res);
  } catch (e) {
    json(res, 500, { error: 'Внутренняя ошибка', details: String(e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`ZAKirov server started: http://localhost:${PORT}`);
});
