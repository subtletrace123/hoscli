const form = document.querySelector('#password-change-form');
const message = document.querySelector('#password-change-message');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  message.className = 'form-message';
  if (!form.reportValidity()) return;

  try {
    const response = await fetch('/api/clinic/password-change', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? 'パスワードを変更できませんでした。');
    window.location.assign('/clinic/reservations/new');
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});
