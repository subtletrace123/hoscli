const form = document.querySelector('#hospital-login-form');
const message = document.querySelector('#hospital-login-message');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  message.className = 'form-message';
  if (!form.reportValidity()) return;

  try {
    const response = await fetch('/api/hospital/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? 'ログインできませんでした。');
    window.location.assign('/hospital/reservation-slots');
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});
