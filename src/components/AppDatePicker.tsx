import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export type DateValueFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY';
export type DateDisplayFormat = 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'readable';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function clampDayToMonth(year: number, month: number, day: number): number {
  const maxDay = daysInMonth(year, month);
  return Math.min(Math.max(1, day), maxDay);
}

export function getLocalTodayParts(now: Date = new Date()): DateParts {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

export function formatDateIso(parts: DateParts): string {
  const y = String(parts.year).padStart(4, '0');
  const m = String(parts.month).padStart(2, '0');
  const d = String(parts.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateGb(parts: DateParts): string {
  const y = String(parts.year).padStart(4, '0');
  const m = String(parts.month).padStart(2, '0');
  const d = String(parts.day).padStart(2, '0');
  return `${d}/${m}/${y}`;
}

export function getLocalTodayIso(now: Date = new Date()): string {
  return formatDateIso(getLocalTodayParts(now));
}

export function toLocalIsoDateFromDate(now: Date = new Date()): string {
  return formatDateIso(getLocalTodayParts(now));
}

export function getLocalTodayGb(now: Date = new Date()): string {
  return formatDateGb(getLocalTodayParts(now));
}

export function formatReadableDate(parts: DateParts): string {
  const dt = new Date(parts.year, parts.month - 1, parts.day);
  const wd = SHORT_WEEKDAYS[dt.getDay()] || '';
  const mon = SHORT_MONTHS[parts.month - 1] || '';
  return `${wd}, ${String(parts.day).padStart(2, '0')} ${mon} ${parts.year}`;
}

export function parseDateParts(
  raw?: string | null,
  minYear: number = 1900,
  maxYear: number = 2150
): DateParts | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toUpperCase() === 'LIFETIME') return null;

  // Strip time portion if ISO timestamp e.g. 2026-11-26T10:30:00Z
  const dateOnly = trimmed.includes('T') ? trimmed.split('T')[0] : trimmed.split(' ')[0];

  let year = 0;
  let month = 0;
  let day = 0;

  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(dateOnly)) {
    const [yStr, mStr, dStr] = dateOnly.split(/[-/]/);
    year = Number(yStr);
    month = Number(mStr);
    day = Number(dStr);
  } else if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(dateOnly)) {
    const [dStr, mStr, yStr] = dateOnly.split(/[-/]/);
    day = Number(dStr);
    month = Number(mStr);
    year = Number(yStr);
  } else {
    return null;
  }

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < minYear ||
    year > maxYear ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    return null;
  }

  return { year, month, day };
}

export function getYearGridPage(
  anchorYear: number,
  pageOffset: number = 0,
  minYear: number = 1950,
  maxYear: number = 2100
): { years: number[]; startYear: number; endYear: number } {
  const PAGE_SIZE = 12; // 4 rows x 3 columns
  const baseBlockStart = 2020 + Math.floor((anchorYear - 2020) / PAGE_SIZE) * PAGE_SIZE;
  let startYear = baseBlockStart + pageOffset * PAGE_SIZE;
  if (startYear < minYear) startYear = minYear;
  if (startYear + PAGE_SIZE - 1 > maxYear) {
    startYear = Math.max(minYear, maxYear - PAGE_SIZE + 1);
  }
  const years: number[] = [];
  for (let y = startYear; y < startYear + PAGE_SIZE && y <= maxYear; y++) {
    years.push(y);
  }
  return {
    years,
    startYear: years[0] ?? startYear,
    endYear: years[years.length - 1] ?? startYear,
  };
}

export interface AppDatePickerProps {
  value: string;
  onChange: (nextValue: string) => void;
  valueFormat?: DateValueFormat;
  displayFormat?: DateDisplayFormat;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  placeholder?: string;
  minYear?: number;
  maxYear?: number;
  theme?: 'light' | 'dark';
  compact?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
  title?: string;
}

export const AppDatePicker: React.FC<AppDatePickerProps> = ({
  value,
  onChange,
  valueFormat = 'YYYY-MM-DD',
  displayFormat = 'DD/MM/YYYY',
  disabled = false,
  allowClear = false,
  placeholder = 'Select Date',
  minYear = 1950,
  maxYear = 2100,
  theme = 'light',
  compact = false,
  className = '',
  id,
  ariaLabel = 'Select Date',
  title,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<'calendar' | 'year' | 'month'>('calendar');
  const [draft, setDraft] = useState<DateParts>(() => getLocalTodayParts());
  const [viewYear, setViewYear] = useState<number>(() => getLocalTodayParts().year);
  const [viewMonth, setViewMonth] = useState<number>(() => getLocalTodayParts().month);
  const [yearPageOffset, setYearPageOffset] = useState<number>(0);

  const parsedValue = useMemo(
    () => parseDateParts(value, minYear, maxYear),
    [value, minYear, maxYear]
  );

  const today = useMemo(() => getLocalTodayParts(), [isOpen]);

  const openModal = () => {
    if (disabled) return;
    const current = getLocalTodayParts();
    const initial = parsedValue || current;
    setDraft(initial);
    setViewYear(initial.year);
    setViewMonth(initial.month);
    setYearPageOffset(0);
    setPickerMode('calendar');
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const displayLabel = useMemo(() => {
    if (!parsedValue) return '';
    if (displayFormat === 'YYYY-MM-DD') return formatDateIso(parsedValue);
    if (displayFormat === 'readable') return formatReadableDate(parsedValue);
    return formatDateGb(parsedValue);
  }, [parsedValue, displayFormat]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay(); // 0=Sun..6=Sat
    const totalDays = daysInMonth(viewYear, viewMonth);
    const cells: Array<number | null> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push(null);
    }
    for (let d = 1; d <= totalDays; d++) {
      cells.push(d);
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }
    return cells;
  }, [viewYear, viewMonth]);

  const yearGrid = useMemo(
    () => getYearGridPage(draft.year, yearPageOffset, minYear, maxYear),
    [draft.year, yearPageOffset, minYear, maxYear]
  );

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      if (viewYear > minYear) {
        setViewYear((y) => y - 1);
        setViewMonth(12);
      }
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      if (viewYear < maxYear) {
        setViewYear((y) => y + 1);
        setViewMonth(1);
      }
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (day: number) => {
    setDraft({ year: viewYear, month: viewMonth, day });
  };

  const handleSelectYear = (year: number) => {
    const nextDay = clampDayToMonth(year, draft.month, draft.day);
    setDraft({ year, month: draft.month, day: nextDay });
    setViewYear(year);
    setPickerMode('calendar');
  };

  const handleSelectMonth = (month: number) => {
    const nextDay = clampDayToMonth(viewYear, month, draft.day);
    setDraft({ year: viewYear, month, day: nextDay });
    setViewMonth(month);
    setPickerMode('calendar');
  };

  const handleJumpToday = () => {
    const t = getLocalTodayParts();
    setDraft(t);
    setViewYear(t.year);
    setViewMonth(t.month);
    setYearPageOffset(0);
    setPickerMode('calendar');
  };

  const handleConfirm = () => {
    const formatted = valueFormat === 'DD/MM/YYYY' ? formatDateGb(draft) : formatDateIso(draft);
    onChange(formatted);
    setIsOpen(false);
  };

  const handleClear = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    onChange('');
    setIsOpen(false);
  };

  const isDark = theme === 'dark';

  const triggerClasses = className
    ? className
    : isDark
      ? `w-full ${compact ? 'min-h-[34px] px-2.5 py-1 text-xs' : 'min-h-[42px] px-3 py-2 text-xs'} rounded-xl bg-[#1b284f] border border-slate-700 text-white hover:border-cyan-400`
      : `w-full ${compact ? 'min-h-[30px] px-2 py-1 text-[11px]' : 'min-h-[40px] px-3 py-2 text-xs'} rounded-xl bg-white border border-slate-300 text-slate-800 hover:border-slate-500`;

  return (
    <>
      <div className="relative flex items-center w-full">
        <button
          id={id}
          type="button"
          disabled={disabled}
          onClick={openModal}
          aria-label={ariaLabel}
          title={title}
          className={`flex items-center justify-between gap-2 text-left font-semibold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${triggerClasses}`}
        >
          <span className={`truncate font-mono tabular-nums ${displayLabel ? '' : isDark ? 'text-slate-400 font-sans' : 'text-slate-400 font-sans'}`}>
            {displayLabel || placeholder}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {allowClear && value && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                onClick={handleClear}
                aria-label="Clear date"
                className={`p-0.5 rounded-md ${isDark ? 'text-slate-400 hover:text-white hover:bg-slate-700' : 'text-slate-400 hover:text-red-600 hover:bg-slate-100'}`}
              >
                <X className="w-3.5 h-3.5" />
              </span>
            )}
            <Calendar className={`w-3.5 h-3.5 ${isDark ? 'text-cyan-400' : 'text-emerald-600'}`} />
          </span>
        </button>
      </div>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
            onClick={() => setIsOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Date Picker"
          >
            <div
              className="w-full max-w-[360px] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-slate-900 animate-in fade-in zoom-in-95 duration-150"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header: Selected Year (tappable -> 3-col Year Grid) + Formatted Date */}
              <div className="bg-slate-900 text-white px-5 py-4">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setYearPageOffset(0);
                      setPickerMode((m) => (m === 'year' ? 'calendar' : 'year'));
                    }}
                    className={`px-2.5 py-1 rounded-lg text-sm font-mono font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      pickerMode === 'year'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-white/10 hover:bg-white/20 text-emerald-300'
                    }`}
                    title="Tap to open 3-column year selector"
                  >
                    <span>{draft.year}</span>
                    <span className="text-[10px] opacity-85">{pickerMode === 'year' ? '▲' : '▼ Year'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleJumpToday}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  >
                    Today
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setPickerMode('calendar')}
                  className="mt-2 text-left text-xl font-extrabold tracking-tight text-white hover:text-emerald-300 transition-colors cursor-pointer block"
                >
                  {formatReadableDate(draft)}
                </button>
              </div>

              {/* BODY: CALENDAR / 3-COL YEAR GRID / 3-COL MONTH GRID */}
              <div className="p-4">
                {pickerMode === 'year' && (
                  <div className="space-y-3" data-testid="date-picker-year-grid">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={yearGrid.startYear <= minYear}
                        onClick={() => setYearPageOffset((p) => p - 1)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        <span>Prev</span>
                      </button>

                      <span className="text-xs font-bold font-mono tabular-nums text-slate-700">
                        {yearGrid.startYear} – {yearGrid.endYear}
                      </span>

                      <button
                        type="button"
                        disabled={yearGrid.endYear >= maxYear}
                        onClick={() => setYearPageOffset((p) => p + 1)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    {/* 3-Column Year Grid */}
                    <div className="grid grid-cols-3 gap-2">
                      {yearGrid.years.map((yr) => {
                        const isSelected = yr === draft.year;
                        const isCurrent = yr === today.year;
                        return (
                          <button
                            key={yr}
                            type="button"
                            onClick={() => handleSelectYear(yr)}
                            className={`min-h-[44px] rounded-xl text-sm font-mono font-bold tabular-nums transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : isCurrent
                                  ? 'bg-emerald-50 text-emerald-800 border-2 border-emerald-500 hover:bg-emerald-100'
                                  : 'bg-slate-50 text-slate-800 border border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {yr}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {pickerMode === 'month' && (
                  <div className="space-y-3" data-testid="date-picker-month-grid">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-600">Select Month ({viewYear})</span>
                      <button
                        type="button"
                        onClick={() => setPickerMode('year')}
                        className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        Change Year
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {SHORT_MONTHS.map((label, idx) => {
                        const mNum = idx + 1;
                        const isSelected = mNum === viewMonth;
                        return (
                          <button
                            key={label}
                            type="button"
                            onClick={() => handleSelectMonth(mNum)}
                            className={`min-h-[44px] rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'bg-slate-50 text-slate-800 border border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {pickerMode === 'calendar' && (
                  <div className="space-y-3">
                    {/* Month & Year Navigation Bar */}
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={handlePrevMonth}
                        aria-label="Previous month"
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPickerMode('month')}
                          className="px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-sm font-bold text-slate-900 cursor-pointer"
                          title="Tap to choose month"
                        >
                          {MONTH_NAMES[viewMonth - 1]}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setYearPageOffset(0);
                            setPickerMode('year');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-emerald-100 text-sm font-mono font-bold text-slate-900 cursor-pointer"
                          title="Tap to choose year"
                        >
                          {viewYear}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleNextMonth}
                        aria-label="Next month"
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Weekday Header */}
                    <div className="grid grid-cols-7 gap-1 text-center">
                      {WEEKDAYS.map((wd) => (
                        <div key={wd} className="py-1 text-[11px] font-bold text-slate-400">
                          {wd}
                        </div>
                      ))}
                    </div>

                    {/* 7-Column Days Grid */}
                    <div className="grid grid-cols-7 gap-1">
                      {calendarCells.map((dayNum, idx) => {
                        if (dayNum === null) {
                          return <div key={`empty-${idx}`} className="min-h-[38px]" />;
                        }
                        const isSelected =
                          draft.year === viewYear &&
                          draft.month === viewMonth &&
                          draft.day === dayNum;
                        const isToday =
                          today.year === viewYear &&
                          today.month === viewMonth &&
                          today.day === dayNum;

                        return (
                          <button
                            key={dayNum}
                            type="button"
                            onClick={() => handleSelectDay(dayNum)}
                            className={`min-h-[38px] rounded-xl text-xs font-mono font-bold tabular-nums transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : isToday
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-500 hover:bg-emerald-100'
                                  : 'text-slate-800 hover:bg-slate-100'
                            }`}
                          >
                            {dayNum}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Footer: Clear (optional) + Cancel + OK */}
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                <div>
                  {allowClear && (
                    <button
                      type="button"
                      onClick={() => handleClear()}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirm}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white shadow-xs cursor-pointer"
                  >
                    OK
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export interface AppYearPickerButtonProps {
  year: number;
  onChange: (nextYear: number) => void;
  minYear?: number;
  maxYear?: number;
  className?: string;
}

/**
 * Shared 3-column Year Grid Modal trigger for Month/Year views (e.g. Daily Hisab Register).
 * Eliminates long native year <select> dropdowns while preserving consistent UX.
 */
export const AppYearPickerButton: React.FC<AppYearPickerButtonProps> = ({
  year,
  onChange,
  minYear = 1990,
  maxYear = 2100,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [draftYear, setDraftYear] = useState(year);
  const [pageOffset, setPageOffset] = useState(0);
  const currentYear = new Date().getFullYear();

  const yearGrid = useMemo(
    () => getYearGridPage(draftYear, pageOffset, minYear, maxYear),
    [draftYear, pageOffset, minYear, maxYear]
  );

  const openModal = () => {
    setDraftYear(year);
    setPageOffset(0);
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:border-emerald-500 rounded-xl text-xs sm:text-sm font-mono font-bold text-slate-900 cursor-pointer ${className}`}
        title="Tap to select year from 3-column grid"
      >
        <Calendar className="w-3.5 h-3.5 text-emerald-600" />
        <span>{year}</span>
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
            onClick={() => setIsOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Select Year"
          >
            <div
              className="w-full max-w-[340px] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-emerald-300 font-bold">
                    Select Year
                  </div>
                  <div className="text-2xl font-mono font-black tabular-nums mt-0.5">{draftYear}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDraftYear(currentYear);
                    setPageOffset(0);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  This Year
                </button>
              </div>

              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={yearGrid.startYear <= minYear}
                    onClick={() => setPageOffset((p) => p - 1)}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Prev</span>
                  </button>
                  <span className="text-xs font-bold font-mono tabular-nums text-slate-700">
                    {yearGrid.startYear} – {yearGrid.endYear}
                  </span>
                  <button
                    type="button"
                    disabled={yearGrid.endYear >= maxYear}
                    onClick={() => setPageOffset((p) => p + 1)}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {yearGrid.years.map((yr) => {
                    const isSelected = yr === draftYear;
                    const isCurrent = yr === currentYear;
                    return (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => setDraftYear(yr)}
                        className={`min-h-[44px] rounded-xl text-sm font-mono font-bold tabular-nums transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : isCurrent
                              ? 'bg-emerald-50 text-emerald-800 border-2 border-emerald-500 hover:bg-emerald-100'
                              : 'bg-slate-50 text-slate-800 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {yr}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange(draftYear);
                    setIsOpen(false);
                  }}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white shadow-xs cursor-pointer"
                >
                  OK
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
