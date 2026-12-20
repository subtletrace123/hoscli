const dateInput = document.querySelector('#slot-date');
const form = document.querySelector('#slot-form');
const list = document.querySelector('#configured-slots');
const message = document.querySelector('#slot-message');

async function loadSlots() {
  list.replaceChildren();
  message.textContent = '';
  message.className = 'form-message';
  if (!dateInput.value) return;

  try {
    const response = await fetch(`/api/hospital/reservation-slots?date=${encodeURIComponent(dateInput.value)}`, { credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '設定済みの枠を取得できませんでした。');
    if (!data.slots.length) {
      const empty = document.createElement('li');
      empty.textContent = 'この日の設定済み枠はありません。';
      list.append(empty);
      return;
    }
    for (const slot of data.slots) {
      const item = document.createElement('li');
      item.textContent = `${String(slot.visit_time).slice(0, 5)}・${slot.referral_category}：定員${slot.capacity}、予約${slot.reserved_count}`;
      list.append(item);
    }
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
}

dateInput.addEventListener('change', loadSlots);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  message.className = 'form-message';
  if (!form.reportValidity() || !dateInput.value) {
    message.textContent = '設定日を選んでください。';
    message.classList.add('error');
    return;
  }
  const body = {
    visitDate: dateInput.value,
    visitTime: document.querySelector('#slot-time').value,
    referralCategory: document.querySelector('#slot-category').value,
    capacity: Number(document.querySelector('#slot-capacity').value),
  };

  try {
    const response = await fetch('/api/hospital/reservation-slots', {
      method: 'PUT', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '枠を保存できませんでした。');
    message.textContent = '予約枠を保存しました。';
    message.classList.add('success');
    await loadSlots();
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});
