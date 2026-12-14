const assert = require("node:assert/strict");
const test = require("node:test");

const { isJapaneseNationalHoliday } = require("../src/calendar/is-japanese-national-holiday");

test("Japanese national holiday calendar includes the 2027 Coming of Age Day", () => {
  assert.equal(isJapaneseNationalHoliday("2027-01-11"), true);
});

test("Japanese national holiday calendar matches the published 2027 dates", () => {
  const dates = [
    "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-21", "2027-03-22",
    "2027-04-29", "2027-05-03", "2027-05-04", "2027-05-05", "2027-07-19", "2027-08-11",
    "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03", "2027-11-23",
  ];
  for (const date of dates) assert.equal(isJapaneseNationalHoliday(date), true, date);
  assert.equal(isJapaneseNationalHoliday("2027-07-20"), false);
  assert.equal(isJapaneseNationalHoliday("2027-10-12"), false);
});

test("Japanese national holiday calendar includes citizen and substitute holidays", () => {
  assert.equal(isJapaneseNationalHoliday("2026-09-22"), true);
  assert.equal(isJapaneseNationalHoliday("2027-03-22"), true);
  assert.equal(isJapaneseNationalHoliday("2021-08-09"), true);
});

test("Japanese national holiday calendar leaves ordinary weekdays available", () => {
  assert.equal(isJapaneseNationalHoliday("2027-01-18"), false);
});

test("Japanese national holiday calendar rejects malformed dates safely", () => {
  assert.equal(isJapaneseNationalHoliday("2027-02-30"), false);
  assert.equal(isJapaneseNationalHoliday("2027/01/11"), false);
});
