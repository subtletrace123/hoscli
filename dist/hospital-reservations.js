const PAGE_SIZE = 25;
const filters = document.querySelector('#reservation-filters');
const body = document.querySelector('#reservations-body');
const message = document.querySelector('#reservation-message');
const previousButton = document.querySelector('#previous-page');
const nextButton = document.querySelector('#next-page');
const pageLabel = document.querySelector('#page-label');
let offset = 0;
const claimPrintJobsButton = document.querySelector('#claim-print-jobs');
const printJobMessage = document.querySelector('#print-job-message');
const printJobList = document.querySelector('#print-job-list');

function addCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value ?? '';
  row.append(cell);
}

function reservationDate(value) {
  return String(value ?? '').slice(0, 10);
}

function renderReservations(reservations) {
  body.replaceChildren();
  for (const reservation of reservations) {
    const row = document.createElement('tr');
    row.dataset.reservationId = reservation.id;
    addCell(row, reservationDate(reservation.visit_date));
    addCell(row, String(reservation.visit_time).slice(0, 5));
    addCell(row, reservation.clinic_name);
    addCell(row, reservation.patient_name);
    addCell(row, reservation.referral_category);
    addCell(row, reservation.status === 'confirmed' ? '予約中' : '取消済み');

    const actions = document.createElement('td');
    if (reservation.status === 'confirmed') {
      const reschedule = document.createElement('form');
      reschedule.className = 'reschedule-form';
      const dateLabel = document.createElement('label');
      dateLabel.append('変更日 ');
      const dateInput = document.createElement('input');
      dateInput.name = 'visitDate';
      dateInput.type = 'date';
      dateInput.required = true;
      dateLabel.append(dateInput);
      const timeLabel = document.createElement('label');
      timeLabel.append('時間 ');
      const timeInput = document.createElement('input');
      timeInput.name = 'visitTime';
      timeInput.type = 'time';
      timeInput.required = true;
      timeLabel.append(timeInput);
      const rescheduleButton = document.createElement('button');
      rescheduleButton.type = 'submit';
      rescheduleButton.textContent = '日時変更';
      reschedule.append(dateLabel, timeLabel, rescheduleButton);
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.dataset.action = 'cancel';
      cancel.textContent = '取消';
      actions.append(reschedule, cancel);
    } else {
      actions.textContent = '操作なし';
    }
    row.append(actions);
    body.append(row);
  }
  if (!reservations.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 7;
    cell.textContent = '該当する予約はありません。';
    row.append(cell);
    body.append(row);
  }
}

async function loadReservations() {
  message.className = 'form-message';
  message.textContent = '';
  const query = new URLSearchParams({ limit: String(PAGE_SIZE + 1), offset: String(offset) });
  for (const [key, value] of new FormData(filters)) if (value) query.set(key, value);
  try {
    const response = await fetch(`/api/hospital/reservations?${query}`, { credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '予約一覧を取得できませんでした。');
    renderReservations(data.reservations.slice(0, PAGE_SIZE));
    previousButton.disabled = offset === 0;
    nextButton.disabled = data.reservations.length <= PAGE_SIZE;
    pageLabel.textContent = `${Math.floor(offset / PAGE_SIZE) + 1}ページ`;
  } catch (error) {
    body.replaceChildren();
    message.textContent = error.message;
    message.classList.add('error');
  }
}

async function updateReservation(reservationId, changes, successMessage) {
  const response = await fetch(`/api/hospital/reservations/${encodeURIComponent(reservationId)}`, {
    method: 'PATCH', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? '予約を更新できませんでした。');
  await loadReservations();
  message.className = 'form-message success';
  message.textContent = successMessage;
}

filters.addEventListener('submit', (event) => {
  event.preventDefault();
  offset = 0;
  loadReservations();
});
claimPrintJobsButton.addEventListener('click', async () => {
  claimPrintJobsButton.disabled = true;
  printJobMessage.className = 'form-message';
  printJobMessage.textContent = '';
  printJobList.replaceChildren();
  try {
    const response = await fetch('/api/hospital/print-jobs/claim', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ limit: 10 }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '連絡票を取得できませんでした。');
    for (const job of data.jobs) {
      const item = document.createElement('li');
      item.dataset.printJobId = job.id;
      const link = document.createElement('a');
      link.href = `/api/hospital/print-jobs/${encodeURIComponent(job.id)}/slip`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = '変更連絡票を開く';
      const printed = document.createElement('button');
      printed.type = 'button';
      printed.dataset.action = 'printed';
      printed.textContent = '印刷済みにする';
      const failed = document.createElement('button');
      failed.type = 'button';
      failed.dataset.action = 'failed';
      failed.textContent = '印刷失敗を記録';
      item.append(link, ' ', printed, ' ', failed);
      printJobList.append(item);
    }
    printJobMessage.textContent = data.jobs.length
      ? `${data.jobs.length}件の連絡票を取得しました。印刷後に印刷済みとして記録してください。`
      : '未処理の連絡票はありません。';
  } catch (error) {
    printJobMessage.textContent = error.message;
    printJobMessage.classList.add('error');
  } finally {
    claimPrintJobsButton.disabled = false;
  }
});
printJobList.addEventListener('click', async (event) => {
  const action = event.target.dataset.action;
  if (action !== 'printed' && action !== 'failed') return;
  const item = event.target.closest('li');
  const failed = action === 'failed';
  if (!window.confirm(failed ? '印刷失敗を記録して再試行対象にしますか？' : 'この連絡票を印刷済みとして記録しますか？')) return;
  event.target.disabled = true;
  try {
    const response = await fetch(`/api/hospital/print-jobs/${encodeURIComponent(item.dataset.printJobId)}`, {
      method: 'PATCH', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(failed ? { failed: true } : { printed: true }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message ?? '印刷済みとして記録できませんでした。');
    item.remove();
    printJobMessage.className = 'form-message success';
    printJobMessage.textContent = failed
      ? (data.job.status === 'pending' ? '印刷失敗を記録し、再試行対象に戻しました。' : '印刷失敗の上限に達したため、このジョブを停止しました。')
      : '連絡票を印刷済みとして記録しました。';
  } catch (error) {
    event.target.disabled = false;
    printJobMessage.className = 'form-message error';
    printJobMessage.textContent = error.message;
  }
});
previousButton.addEventListener('click', () => {
  offset = Math.max(0, offset - PAGE_SIZE);
  loadReservations();
});
nextButton.addEventListener('click', () => {
  offset += PAGE_SIZE;
  loadReservations();
});
body.addEventListener('click', async (event) => {
  if (event.target.dataset.action !== 'cancel') return;
  const row = event.target.closest('tr');
  if (!window.confirm('この予約を取り消しますか？')) return;
  try {
    await updateReservation(row.dataset.reservationId, { status: 'cancelled' }, '予約を取り消しました。');
  } catch (error) {
    message.textContent = error.message;
    message.className = 'form-message error';
  }
});
body.addEventListener('submit', async (event) => {
  const form = event.target.closest('.reschedule-form');
  if (!form) return;
  event.preventDefault();
  const row = form.closest('tr');
  if (!form.reportValidity()) return;
  const changes = Object.fromEntries(new FormData(form));
  if (!window.confirm(`予約日時を${changes.visitDate} ${changes.visitTime}へ変更しますか？`)) return;
  try {
    await updateReservation(row.dataset.reservationId, changes, '予約日時を変更しました。');
  } catch (error) {
    message.textContent = error.message;
    message.className = 'form-message error';
  }
});

loadReservations();
