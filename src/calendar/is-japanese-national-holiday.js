function formatDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function weekdayOf(date) {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay();
}

function nthWeekdayOfMonth(year, month, weekday, occurrence) {
  const firstWeekday = weekdayOf(formatDate(year, month, 1));
  const day = 1 + ((weekday - firstWeekday + 7) % 7) + (occurrence - 1) * 7;
  return formatDate(year, month, day);
}

function vernalEquinoxDay(year) {
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function autumnalEquinoxDay(year) {
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function getNationalHolidays(year) {
  const holidays = new Set([
    formatDate(year, 1, 1),
    nthWeekdayOfMonth(year, 1, 1, 2),
    formatDate(year, 2, 11),
    formatDate(year, 2, 23),
    formatDate(year, 3, vernalEquinoxDay(year)),
    formatDate(year, 4, 29),
    formatDate(year, 5, 3),
    formatDate(year, 5, 4),
    formatDate(year, 5, 5),
    nthWeekdayOfMonth(year, 7, 1, 3),
    formatDate(year, 8, 11),
    nthWeekdayOfMonth(year, 9, 1, 3),
    formatDate(year, 9, autumnalEquinoxDay(year)),
    nthWeekdayOfMonth(year, 10, 1, 2),
    formatDate(year, 11, 3),
    formatDate(year, 11, 23),
  ]);

  if (year === 2020) {
    holidays.delete(formatDate(year, 7, 20));
    holidays.delete(formatDate(year, 10, 12));
    holidays.add(formatDate(year, 7, 23));
    holidays.add(formatDate(year, 7, 24));
    holidays.add(formatDate(year, 8, 10));
  } else if (year === 2021) {
    holidays.delete(formatDate(year, 7, 19));
    holidays.delete(formatDate(year, 10, 11));
    holidays.add(formatDate(year, 7, 22));
    holidays.add(formatDate(year, 7, 23));
    holidays.delete(formatDate(year, 8, 11));
    holidays.add(formatDate(year, 8, 8));
  }

  for (let month = 1; month <= 12; month += 1) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let day = 2; day < daysInMonth; day += 1) {
      const date = formatDate(year, month, day);
      const previousDate = formatDate(year, month, day - 1);
      const nextDate = formatDate(year, month, day + 1);
      if (!holidays.has(date) && holidays.has(previousDate) && holidays.has(nextDate)) {
        holidays.add(date);
      }
    }
  }

  for (const date of [...holidays]) {
    if (weekdayOf(date) !== 0) continue;
    let substitute = new Date(`${date}T00:00:00.000Z`);
    do {
      substitute.setUTCDate(substitute.getUTCDate() + 1);
    } while (holidays.has(substitute.toISOString().slice(0, 10)));
    holidays.add(substitute.toISOString().slice(0, 10));
  }

  return holidays;
}

function isJapaneseNationalHoliday(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const year = Number(date.slice(0, 4));
  if (year < 2020 || year > 2099) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) return false;
  return getNationalHolidays(year).has(date);
}

module.exports = { isJapaneseNationalHoliday };
