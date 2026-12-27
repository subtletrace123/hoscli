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
    body.append(row);
  }
  if (reservations.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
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
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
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
