const adminLoginBox = document.getElementById('adminLogin');
const adminPanel = document.getElementById('adminPanel');
const adminError = document.getElementById('adminError');
let token = '';

document.getElementById('adminLoginBtn').onclick = async () => {
  adminError.textContent = '';
  const email = document.getElementById('adminEmail').value;
  const password = document.getElementById('adminPassword').value;
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (!res.ok || data.user.role !== 'admin') {
    adminError.textContent = 'Неверные данные администратора';
    return;
  }
  token = data.token;
  adminLoginBox.classList.add('hidden');
  adminPanel.classList.remove('hidden');
  await loadUsers();
};

document.getElementById('createUserBtn').onclick = async () => {
  const email = document.getElementById('newUserEmail').value;
  const password = document.getElementById('newUserPassword').value;
  const res = await fetch('/api/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ email, password })
  });
  if (!res.ok) {
    alert('Ошибка создания пользователя');
    return;
  }
  document.getElementById('newUserEmail').value = '';
  document.getElementById('newUserPassword').value = '';
  await loadUsers();
};

async function loadUsers() {
  const res = await fetch('/api/admin/users', { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json();
  const el = document.getElementById('usersTable');
  el.innerHTML = data.users.map((u) => `<div class="row">${u.email} — ${u.profile.username || '(без профиля)'}</div>`).join('');
}
