const form = document.querySelector('#login-form');
const password = document.querySelector('#password');
const toggle = document.querySelector('#toggle-password');
const message = document.querySelector('#form-message');

toggle.addEventListener('click', () => {
  const visible = password.type === 'text';
  password.type = visible ? 'password' : 'text';
  toggle.textContent = visible ? '表示' : '非表示';
  toggle.setAttribute('aria-label', visible ? 'パスワードを表示' : 'パスワードを隠す');
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  message.className = 'form-message';
  if (!form.reportValidity()) return;

  const body = Object.fromEntries(new FormData(form));
  try {
    const response = await fetch('/api/clinic/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? 'ログインできませんでした。');
    if (data.passwordChangeRequired) {
      window.location.assign('/clinic/password-change');
      return;
    }
    window.location.assign('/clinic/reservations/new');
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});
