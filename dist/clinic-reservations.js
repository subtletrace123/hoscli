const body = document.querySelector('#reservations-body');
const message = document.querySelector('#reservation-message');
const previousButton = document.querySelector('#previous-page');
const nextButton = document.querySelector('#next-page');
const pageLabel = document.querySelector('#page-label');
const PAGE_SIZE = 25;
let offset = 0;

function appendCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  row.append(cell);
  return cell;
}

function addRescheduleForm(cell, reservation, visitDate, visitTime) {
  if (reservation.status !== 'confirmed') return;

  const form = document.createElement('form');
  form.className = 'reschedule-form';
  const dateLabel = document.createElement('label');
  dateLabel.textContent = '来院日';
  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.value = visitDate;
  dateInput.required = true;
  dateLabel.append(dateInput);
  const timeLabel = document.createElement('label');
  timeLabel.textContent = '時間';
  const timeInput = document.createElement('input');
  timeInput.type = 'time';
  timeInput.value = visitTime;
  timeInput.required = true;
  timeLabel.append(timeInput);
  const submitButton = document.createElement('button');
  submitButton.type = 'submit';
  submitButton.textContent = '変更を保存';
  form.append(dateLabel, timeLabel, submitButton);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.className = 'form-message';
    message.textContent = '';
    submitButton.disabled = true;
    try {
      const response = await fetch(`/api/clinic/reservations/${encodeURIComponent(reservation.id)}`, {
        method: 'PATCH', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visitDate: dateInput.value, visitTime: timeInput.value }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? '予約日時を変更できませんでした。');
      if (!await loadReservations()) return;
      message.textContent = '予約日時を変更しました。';
      message.classList.add('success');
    } catch (error) {
      message.textContent = error.message;
      message.classList.add('error');
      submitButton.disabled = false;
    }
  });
  cell.append(form);
}

function renderReservations(reservations) {
  body.replaceChildren();
  for (const reservation of reservations) {
    const row = document.createElement('tr');
    const visitDate = typeof reservation.visit_date === 'string'
      ? reservation.visit_date.slice(0, 10)
      : new Date(reservation.visit_date).toISOString().slice(0, 10);
    const visitTime = typeof reservation.visit_time === 'string'
      ? reservation.visit_time.slice(0, 5)
      : new Date(reservation.visit_time).toISOString().slice(11, 16);
    appendCell(row, visitDate);
    appendCell(row, visitTime);
    appendCell(row, reservation.patient_name);
    appendCell(row, reservation.referral_category);
    appendCell(row, reservation.status === 'cancelled' ? '取消済み' : '予約中');
    const actionCell = document.createElement('td');
    addRescheduleForm(actionCell, reservation, visitDate, visitTime);
    row.append(actionCell);
    body.append(row);
  }
  if (reservations.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.textContent = '表示する予約はありません。';
    row.append(cell);
    body.append(row);
  }
}

async function loadReservations() {
  message.textContent = '';
  try {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE + 1), offset: String(offset) });
    const response = await fetch(`/api/clinic/reservations?${query}`, { credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '予約一覧を読み込めませんでした。');
    renderReservations(data.reservations.slice(0, PAGE_SIZE));
    previousButton.disabled = offset === 0;
    nextButton.disabled = data.reservations.length <= PAGE_SIZE;
    pageLabel.textContent = `${Math.floor(offset / PAGE_SIZE) + 1}ページ`;
    return true;
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
    return false;
  }
}

previousButton.addEventListener('click', () => {
  offset = Math.max(0, offset - PAGE_SIZE);
  loadReservations();
});
nextButton.addEventListener('click', () => {
  offset += PAGE_SIZE;
  loadReservations();
});

loadReservations();
