import assert from 'node:assert/strict';
import {
  clampDayToMonth,
  daysInMonth,
  formatDateGb,
  formatDateIso,
  formatReadableDate,
  getLocalTodayGb,
  getLocalTodayIso,
  getLocalTodayParts,
  getYearGridPage,
  parseDateParts,
  toLocalIsoDateFromDate,
} from '../src/components/AppDatePicker.tsx';

function runDatePickerTests() {
  console.log('1. Testing parseDateParts for YYYY-MM-DD, DD/MM/YYYY, ISO timestamps, and invalid values...');
  assert.deepEqual(parseDateParts('2026-11-26'), { year: 2026, month: 11, day: 26 });
  assert.deepEqual(parseDateParts('26/11/2026'), { year: 2026, month: 11, day: 26 });
  assert.deepEqual(parseDateParts('2026-11-26T23:59:59.999Z'), { year: 2026, month: 11, day: 26 });
  assert.equal(parseDateParts('LIFETIME'), null);
  assert.equal(parseDateParts(''), null);
  assert.equal(parseDateParts('2025-02-29'), null, 'Non-leap year Feb 29 must be rejected');
  assert.deepEqual(parseDateParts('2024-02-29'), { year: 2024, month: 2, day: 29 }, 'Leap year Feb 29 must parse');

  console.log('2. Testing formatDateIso, formatDateGb, and formatReadableDate...');
  const sample = { year: 2026, month: 3, day: 5 };
  assert.equal(formatDateIso(sample), '2026-03-05');
  assert.equal(formatDateGb(sample), '05/03/2026');
  assert.match(formatReadableDate(sample), /05 Mar 2026$/);

  console.log('3. Testing daysInMonth and leap-year safe clampDayToMonth...');
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2026, 4), 30);
  assert.equal(clampDayToMonth(2026, 2, 31), 28);
  assert.equal(clampDayToMonth(2024, 2, 31), 29);
  assert.equal(clampDayToMonth(2026, 4, 31), 30);

  console.log('4. Testing 3-column 12-year Year Grid pagination (no random 2041/2050/2070 jumps)...');
  const page0 = getYearGridPage(2026, 0, 1950, 2100);
  assert.equal(page0.years.length, 12, '3-column year grid page must render 12 years (4x3)');
  assert.ok(page0.years.includes(2026), 'Current year 2026 must be included on initial grid page');
  assert.deepEqual(page0.years, [2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031]);

  const prevPage = getYearGridPage(2026, -1, 1950, 2100);
  assert.equal(prevPage.years.length, 12);
  assert.equal(prevPage.startYear, 2008);
  assert.equal(prevPage.endYear, 2019);

  const nextPage = getYearGridPage(2026, 1, 1950, 2100);
  assert.equal(nextPage.years.length, 12);
  assert.equal(nextPage.startYear, 2032);
  assert.equal(nextPage.endYear, 2043);

  const lowerBounded = getYearGridPage(1952, -5, 1950, 2100);
  assert.equal(lowerBounded.startYear, 1950);
  const upperBounded = getYearGridPage(2095, 5, 1950, 2100);
  assert.equal(upperBounded.endYear, 2100);

  console.log('5. Testing local-timezone-safe current date helpers...');
  const customDate = new Date(2026, 10, 26, 23, 55, 0); // 2026-11-26 23:55 local time
  assert.deepEqual(getLocalTodayParts(customDate), { year: 2026, month: 11, day: 26 });
  assert.equal(getLocalTodayIso(customDate), '2026-11-26');
  assert.equal(toLocalIsoDateFromDate(customDate), '2026-11-26');
  assert.equal(getLocalTodayGb(customDate), '26/11/2026');

  console.log('All AppDatePicker logic tests passed.');
}

runDatePickerTests();
