const dateInput = document.querySelector('#visit-date');
const categoryInput = document.querySelector('#referral-category');
const timeInput = document.querySelector('#visit-time');
const form = document.querySelector('#reservation-form');
const message = document.querySelector('#form-message');
let slotRequest = 0;

async function loadSlots() {
  const requestNumber = ++slotRequest;
  timeInput.replaceChildren(new Option('空き枠を確認しています…', ''));
  timeInput.disabled = true;
  message.textContent = '';
  message.className = 'form-message';
  if (!dateInput.value || !categoryInput.value) return;

  try {
    const response = await fetch(`/api/clinic/reservation-slots?date=${encodeURIComponent(dateInput.value)}`, { credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '空き枠を取得できませんでした。');
    if (requestNumber !== slotRequest) return;
    const slots = data.slots.filter((slot) => slot.referral_category === categoryInput.value);
    timeInput.replaceChildren(new Option(slots.length ? '時間を選択してください' : '空き枠がありません', ''));
    for (const slot of slots) {
      const time = String(slot.visit_time).slice(0, 5);
      timeInput.add(new Option(`${time}（残り${slot.remaining_capacity}件）`, time));
    }
    timeInput.disabled = slots.length === 0;
  } catch (error) {
    if (requestNumber !== slotRequest) return;
    timeInput.replaceChildren(new Option('空き枠を確認できません', ''));
    message.textContent = error.message;
    message.classList.add('error');
  }
}

dateInput.addEventListener('change', loadSlots);
categoryInput.addEventListener('change', loadSlots);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  message.className = 'form-message';
  if (!form.reportValidity()) return;
  const body = Object.fromEntries(new FormData(form));
  if (!body.phoneNumber) delete body.phoneNumber;

  try {
    const response = await fetch('/api/clinic/reservations', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '予約を登録できませんでした。');
    message.textContent = '予約を登録しました。';
    message.classList.add('success');
    form.reset();
    timeInput.disabled = true;
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});
