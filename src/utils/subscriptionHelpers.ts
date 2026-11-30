import type {
  DefaultSubscriptionPricing,
  PaymentStatusType,
  ShopAccount,
  SubscriptionAlertMilestone,
  SubscriptionDiscountType,
  SubscriptionPackageConfig,
  SubscriptionPlanType,
} from '../types/pos';

export const INITIAL_SUBSCRIPTION_PRICING: DefaultSubscriptionPricing = {
  oneDay: 200,
  sevenDays: 1000,
  hourlyRate: 50,
  lifetime: 25000,
  oneMonth: 1500,
  threeMonths: 4000,
  sixMonths: 7500,
  eightMonths: 9500,
  twelveMonths: 14000,
};

export function createDefaultSubscriptionPackages(
  pricing: Partial<DefaultSubscriptionPricing> = INITIAL_SUBSCRIPTION_PRICING,
  nowIso: string = new Date().toISOString()
): SubscriptionPackageConfig[] {
  const merged = { ...INITIAL_SUBSCRIPTION_PRICING, ...pricing };
  return [
    {
      id: 'pkg-hourly',
      planKey: 'hourly',
      name: 'Hourly Access',
      description: 'Flexible pay-per-hour subscription for short shifts or temporary billing.',
      enabled: true,
      durationType: 'hours',
      durationValue: 1,
      defaultPrice: Math.max(0, Number(merged.hourlyRate) || 0),
      sortOrder: 1,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-1-day',
      planKey: '1_day',
      name: '1 Day (24 Hours)',
      description: 'Full POS terminal & inventory access for exactly 24 hours.',
      enabled: true,
      durationType: 'days',
      durationValue: 1,
      defaultPrice: Math.max(0, Number(merged.oneDay) || 0),
      sortOrder: 2,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-7-days',
      planKey: '7_days',
      name: '7 Days Weekly',
      description: 'Weekly full Mart POS subscription for 7 continuous days.',
      enabled: true,
      durationType: 'days',
      durationValue: 7,
      defaultPrice: Math.max(0, Number(merged.sevenDays) || 0),
      sortOrder: 3,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-1-month',
      planKey: '1_month',
      name: '1 Month Standard',
      description: 'Monthly POS & Udhaar ledger subscription using exact calendar-month expiry.',
      enabled: true,
      durationType: 'months',
      durationValue: 1,
      defaultPrice: Math.max(0, Number(merged.oneMonth) || 0),
      sortOrder: 4,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-3-months',
      planKey: '3_months',
      name: '3 Months Quarterly',
      description: 'Quarterly Mart subscription across 3 exact calendar months.',
      enabled: true,
      durationType: 'months',
      durationValue: 3,
      defaultPrice: Math.max(0, Number(merged.threeMonths) || 0),
      sortOrder: 5,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-6-months',
      planKey: '6_months',
      name: '6 Months Half-Year',
      description: 'Six calendar months of uninterrupted POS, billing, and purchase access.',
      enabled: true,
      durationType: 'months',
      durationValue: 6,
      defaultPrice: Math.max(0, Number(merged.sixMonths) || 0),
      sortOrder: 6,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-8-months',
      planKey: '8_months',
      name: '8 Months Seasonal',
      description: 'Eight calendar months subscription plan for extended retail seasons.',
      enabled: true,
      durationType: 'months',
      durationValue: 8,
      defaultPrice: Math.max(0, Number(merged.eightMonths) || 0),
      sortOrder: 7,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-12-months',
      planKey: '12_months',
      name: '12 Months Annual',
      description: 'Full 12 calendar months (1 year) Mart license including leap-year precision.',
      enabled: true,
      durationType: 'months',
      durationValue: 12,
      defaultPrice: Math.max(0, Number(merged.twelveMonths) || 0),
      sortOrder: 8,
      updatedAt: nowIso,
    },
    {
      id: 'pkg-lifetime',
      planKey: 'lifetime',
      name: 'Lifetime Unlimited',
      description: 'Permanent lifetime Mart POS license that never auto-expires.',
      enabled: true,
      durationType: 'lifetime',
      durationValue: 0,
      defaultPrice: Math.max(0, Number(merged.lifetime) || 0),
      sortOrder: 9,
      updatedAt: nowIso,
    },
  ];
}

export function planKeyToPricingField(
  plan: SubscriptionPlanType
): keyof Omit<DefaultSubscriptionPricing, 'previousPrices' | 'lastUpdated' | 'updatedBy'> | null {
  switch (plan) {
    case 'hourly':
      return 'hourlyRate';
    case '1_day':
      return 'oneDay';
    case '7_days':
      return 'sevenDays';
    case '1_month':
      return 'oneMonth';
    case '3_months':
      return 'threeMonths';
    case '6_months':
      return 'sixMonths';
    case '8_months':
      return 'eightMonths';
    case '12_months':
      return 'twelveMonths';
    case 'lifetime':
      return 'lifetime';
    default:
      return null;
  }
}

export function getPlanDisplayLabel(
  plan: SubscriptionPlanType,
  packages?: SubscriptionPackageConfig[],
  hoursCount?: number
): string {
  const pkg = packages?.find((p) => p.planKey === plan);
  if (pkg) {
    if (plan === 'hourly' && hoursCount && hoursCount > 0) {
      return `${pkg.name} (${hoursCount} hr${hoursCount === 1 ? '' : 's'})`;
    }
    return pkg.name;
  }
  switch (plan) {
    case 'hourly':
      return hoursCount && hoursCount > 0 ? `Hourly (${hoursCount} hr${hoursCount === 1 ? '' : 's'})` : 'Hourly Access';
    case '1_day':
      return '1 Day (24 Hours)';
    case '7_days':
      return '7 Days Weekly';
    case '1_month':
      return '1 Month Standard';
    case '3_months':
      return '3 Months Quarterly';
    case '6_months':
      return '6 Months Half-Year';
    case '8_months':
      return '8 Months Seasonal';
    case '12_months':
      return '12 Months Annual';
    case 'lifetime':
      return 'Lifetime Unlimited';
    default:
      return 'Custom Plan';
  }
}

/**
 * Pure UTC calendar-month addition that handles 28/29/30/31-day months & leap years accurately.
 * Example:
 *  - 2024-01-31T10:00:00Z + 1 month -> 2024-02-29T10:00:00Z (leap year)
 *  - 2025-01-31T10:00:00Z + 1 month -> 2025-02-28T10:00:00Z
 *  - 2024-02-29T10:00:00Z + 12 months -> 2025-02-28T10:00:00Z
 */
export function addCalendarMonths(baseMs: number, months: number): number {
  const d = new Date(baseMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const seconds = d.getUTCSeconds();
  const ms = d.getUTCMilliseconds();

  const targetMonthIndex = month + Math.trunc(months);
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedTargetMonth = ((targetMonthIndex % 12) + 12) % 12;

  // Last day of target month in UTC
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedTargetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return Date.UTC(targetYear, normalizedTargetMonth, clampedDay, hours, minutes, seconds, ms);
}

export function calculateExpiryFromPlan(params: {
  baseMs: number;
  plan: SubscriptionPlanType;
  pkg?: SubscriptionPackageConfig;
  hoursCount?: number;
  customDays?: number;
}): {
  expiryAt: string | null;
  expiryDate: string;
  durationDays: number;
  durationLabel: string;
  isLifetime: boolean;
  hoursCount?: number;
} {
  const { baseMs, plan, pkg } = params;

  if (plan === 'lifetime' || pkg?.durationType === 'lifetime') {
    return {
      expiryAt: null,
      expiryDate: 'LIFETIME',
      durationDays: 0,
      durationLabel: pkg?.name || 'Lifetime Unlimited',
      isLifetime: true,
    };
  }

  let endMs = baseMs;
  let durationLabel = pkg?.name || getPlanDisplayLabel(plan);
  let normalizedHours: number | undefined;

  if (plan === 'hourly' || pkg?.durationType === 'hours') {
    const hrs = Math.max(1, Math.round(Number(params.hoursCount) || Number(pkg?.durationValue) || 1));
    normalizedHours = hrs;
    endMs = baseMs + hrs * 60 * 60 * 1000;
    durationLabel = `${hrs} Hour${hrs === 1 ? '' : 's'}`;
  } else if (plan === '1_day') {
    const days = Math.max(1, Math.round(Number(pkg?.durationValue) || 1));
    endMs = baseMs + days * 24 * 60 * 60 * 1000;
    durationLabel = `${days} Day (${days * 24} Hours)`;
  } else if (plan === '7_days') {
    const days = Math.max(1, Math.round(Number(pkg?.durationValue) || 7));
    endMs = baseMs + days * 24 * 60 * 60 * 1000;
    durationLabel = `${days} Days`;
  } else if (plan === '1_month') {
    const months = Math.max(1, Math.round(Number(pkg?.durationValue) || 1));
    endMs = addCalendarMonths(baseMs, months);
    durationLabel = `${months} Month`;
  } else if (plan === '3_months') {
    const months = Math.max(1, Math.round(Number(pkg?.durationValue) || 3));
    endMs = addCalendarMonths(baseMs, months);
    durationLabel = `${months} Months`;
  } else if (plan === '6_months') {
    const months = Math.max(1, Math.round(Number(pkg?.durationValue) || 6));
    endMs = addCalendarMonths(baseMs, months);
    durationLabel = `${months} Months`;
  } else if (plan === '8_months') {
    const months = Math.max(1, Math.round(Number(pkg?.durationValue) || 8));
    endMs = addCalendarMonths(baseMs, months);
    durationLabel = `${months} Months`;
  } else if (plan === '12_months') {
    const months = Math.max(1, Math.round(Number(pkg?.durationValue) || 12));
    endMs = addCalendarMonths(baseMs, months);
    durationLabel = `${months} Months`;
  } else if (pkg?.durationType === 'days') {
    const days = Math.max(1, Math.round(Number(pkg.durationValue) || 30));
    endMs = baseMs + days * 24 * 60 * 60 * 1000;
    durationLabel = `${days} Days`;
  } else if (pkg?.durationType === 'months') {
    const months = Math.max(1, Math.round(Number(pkg.durationValue) || 1));
    endMs = addCalendarMonths(baseMs, months);
    durationLabel = `${months} Months`;
  } else {
    const days = Math.max(1, Math.round(Number(params.customDays) || 30));
    endMs = baseMs + days * 24 * 60 * 60 * 1000;
    durationLabel = `Custom (${days} Days)`;
  }

  const expiryAt = new Date(endMs).toISOString();
  const durationDays = Math.max(1, Math.round((endMs - baseMs) / (24 * 60 * 60 * 1000)));
  return {
    expiryAt,
    expiryDate: expiryAt.slice(0, 10),
    durationDays,
    durationLabel,
    isLifetime: false,
    hoursCount: normalizedHours,
  };
}

export function resolveEffectivePackagePrice(params: {
  plan: SubscriptionPlanType;
  packages: SubscriptionPackageConfig[];
  defaultPricing: DefaultSubscriptionPricing;
  shop?: Partial<ShopAccount> | null;
  hoursCount?: number;
}): { unitPrice: number; totalPrice: number; isCustomMartPrice: boolean } {
  const { plan, packages, defaultPricing, shop, hoursCount } = params;
  const customMap = shop?.customPackagePrices || {};
  const customPkgPrice = customMap[plan];
  const pkg = packages.find((p) => p.planKey === plan);
  const pricingField = planKeyToPricingField(plan);

  let unitPrice: number | undefined;
  let isCustomMartPrice = false;

  if (customPkgPrice !== undefined && Number.isFinite(Number(customPkgPrice)) && Number(customPkgPrice) >= 0) {
    unitPrice = Number(customPkgPrice);
    isCustomMartPrice = true;
  } else if (shop?.pricing && pricingField) {
    const legacyShopPrice = (shop.pricing as any)[pricingField];
    if (legacyShopPrice !== undefined && Number.isFinite(Number(legacyShopPrice)) && Number(legacyShopPrice) >= 0) {
      // Only treat as custom if explicitly differs from global default
      const globalPrice = pkg ? Number(pkg.defaultPrice) : Number((defaultPricing as any)[pricingField] || 0);
      unitPrice = Number(legacyShopPrice);
      isCustomMartPrice = Math.abs(unitPrice - globalPrice) > 0.001;
    }
  }

  if (unitPrice === undefined) {
    if (pkg) {
      unitPrice = Math.max(0, Number(pkg.defaultPrice) || 0);
    } else if (pricingField) {
      unitPrice = Math.max(0, Number((defaultPricing as any)[pricingField]) || 0);
    } else {
      unitPrice = Math.max(0, Number(shop?.pricing?.customPricePerMonth || defaultPricing.oneMonth || 0));
    }
  }

  const totalPrice =
    plan === 'hourly' ? Math.max(0, Math.round(unitPrice * Math.max(1, Number(hoursCount) || 1))) : Math.max(0, Math.round(unitPrice));

  return { unitPrice, totalPrice, isCustomMartPrice };
}

export function computeDiscountAndTotals(params: {
  originalPrice: number;
  discountType?: SubscriptionDiscountType;
  discountValue?: number;
  amountPaid?: number;
}): {
  originalPrice: number;
  discountType: SubscriptionDiscountType;
  discountValue: number;
  discountAmount: number;
  finalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentStatus: PaymentStatusType;
} {
  const originalPrice = Math.max(0, Math.round(Number(params.originalPrice) || 0));
  const discountType: SubscriptionDiscountType = params.discountType === 'percent' ? 'percent' : 'fixed';
  const rawDiscountVal = Math.max(0, Number(params.discountValue) || 0);

  let discountValue = rawDiscountVal;
  let discountAmount = 0;

  if (discountType === 'percent') {
    discountValue = Math.min(100, rawDiscountVal);
    discountAmount = Math.min(originalPrice, Math.round((originalPrice * discountValue) / 100));
  } else {
    discountValue = Math.min(originalPrice, Math.round(rawDiscountVal));
    discountAmount = discountValue;
  }

  const finalAmount = Math.max(0, originalPrice - discountAmount);
  const amountPaid = Math.min(finalAmount, Math.max(0, Math.round(Number(params.amountPaid) || 0)));
  const remainingBalance = Math.max(0, finalAmount - amountPaid);

  let paymentStatus: PaymentStatusType = 'Unpaid';
  if (finalAmount === 0 || (remainingBalance === 0 && finalAmount > 0)) {
    paymentStatus = 'Paid';
  } else if (amountPaid > 0 && remainingBalance > 0) {
    paymentStatus = 'Partially Paid';
  } else {
    paymentStatus = 'Unpaid';
  }

  return {
    originalPrice,
    discountType,
    discountValue,
    discountAmount,
    finalAmount,
    amountPaid,
    remainingBalance,
    paymentStatus,
  };
}

export function formatRemainingCountdown(
  expiryAt: string | null | undefined,
  isLifetime: boolean | undefined,
  nowMs: number
): {
  isLifetime: boolean;
  expired: boolean;
  totalMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  formatted: string;
  shortFormatted: string;
  urgency: 'lifetime' | 'ok' | 'warning' | 'critical' | 'expired';
} {
  if (isLifetime) {
    return {
      isLifetime: true,
      expired: false,
      totalMs: Number.MAX_SAFE_INTEGER,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      formatted: 'Lifetime Active',
      shortFormatted: 'Lifetime Active',
      urgency: 'lifetime',
    };
  }

  if (!expiryAt) {
    return {
      isLifetime: false,
      expired: true,
      totalMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      formatted: '0d 00h 00m 00s',
      shortFormatted: 'Expired',
      urgency: 'expired',
    };
  }

  const expMs = new Date(expiryAt).getTime();
  if (!Number.isFinite(expMs)) {
    return {
      isLifetime: false,
      expired: true,
      totalMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      formatted: '0d 00h 00m 00s',
      shortFormatted: 'Expired',
      urgency: 'expired',
    };
  }

  const diff = Math.max(0, expMs - nowMs);
  if (diff <= 0) {
    return {
      isLifetime: false,
      expired: true,
      totalMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      formatted: '0d 00h 00m 00s',
      shortFormatted: 'Expired',
      urgency: 'expired',
    };
  }

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  const formatted = `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  const shortFormatted =
    days >= 1 ? `${days}d ${pad(hours)}h ${pad(minutes)}m` : `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;

  const urgency: 'ok' | 'warning' | 'critical' =
    diff <= 24 * 60 * 60 * 1000 ? 'critical' : diff <= 7 * 24 * 60 * 60 * 1000 ? 'warning' : 'ok';

  return {
    isLifetime: false,
    expired: false,
    totalMs: diff,
    days,
    hours,
    minutes,
    seconds,
    formatted,
    shortFormatted,
    urgency,
  };
}

export function formatPKR(amount: number | undefined | null): string {
  const num = Number(amount) || 0;
  return `PKR ${num.toLocaleString('en-PK')}`;
}

export const ALERT_MILESTONE_DEFINITIONS: Array<{
  milestone: SubscriptionAlertMilestone;
  thresholdMs: number;
  minPlanDurationMs: number;
  label: string;
}> = [
  { milestone: '7_days', thresholdMs: 7 * 24 * 60 * 60 * 1000, minPlanDurationMs: 7 * 24 * 60 * 60 * 1000 + 60_000, label: '7 Days Remaining' },
  { milestone: '3_days', thresholdMs: 3 * 24 * 60 * 60 * 1000, minPlanDurationMs: 3 * 24 * 60 * 60 * 1000 + 60_000, label: '3 Days Remaining' },
  { milestone: '1_day', thresholdMs: 24 * 60 * 60 * 1000, minPlanDurationMs: 24 * 60 * 60 * 1000 + 60_000, label: '1 Day (24h) Remaining' },
  { milestone: '12_hours', thresholdMs: 12 * 60 * 60 * 1000, minPlanDurationMs: 12 * 60 * 60 * 1000 + 60_000, label: '12 Hours Remaining' },
  { milestone: '1_hour', thresholdMs: 60 * 60 * 1000, minPlanDurationMs: 2 * 60 * 60 * 1000, label: '1 Hour Remaining' },
  { milestone: 'expired', thresholdMs: 0, minPlanDurationMs: 0, label: 'Subscription Expired' },
];

export const LOCKED_ON_EXPIRY_NAV_TARGETS = new Set<string>([
  'New Sale POS',
  'Sale POS',
  'New Sale',
  'Old Sale',
  'New Purchase Entry',
  'Purchase Entry',
  'New Purchase',
  'Old Purchase',
  'Customers',
  'Customers Management',
  'Customer Udhar',
  'Customer Udhaar',
  'Udhaar',
  'Customer Ledgers',
  'Customer Ledger',
  'All Customer Udhar',
  'Customers / Udhaar',
  'Daily Hisab',
  'Cash Reconciliation',
]);

export function isLockedModuleOnExpiry(navTarget: string | null | undefined): boolean {
  if (!navTarget) return false;
  return LOCKED_ON_EXPIRY_NAV_TARGETS.has(navTarget);
}

export function normalizeLockedNavLabel(
  navTarget: string | null | undefined
): 'New Sale' | 'Old Sale' | 'New Purchase' | 'Old Purchase' | 'Customer Udhaar' | 'Daily Hisab' | null {
  if (!navTarget) return null;
  if (navTarget === 'New Sale POS' || navTarget === 'New Sale') return 'New Sale';
  if (navTarget === 'Sale POS' || navTarget === 'Old Sale') return 'Old Sale';
  if (navTarget === 'New Purchase Entry' || navTarget === 'New Purchase') return 'New Purchase';
  if (navTarget === 'Purchase Entry' || navTarget === 'Old Purchase') return 'Old Purchase';
  if (navTarget === 'Daily Hisab' || navTarget === 'Cash Reconciliation') return 'Daily Hisab';
  if (LOCKED_ON_EXPIRY_NAV_TARGETS.has(navTarget)) return 'Customer Udhaar';
  return null;
}

export function isShopCurrentlyExpired(shop: Partial<ShopAccount> | null | undefined, nowMs: number = Date.now()): boolean {
  if (!shop) return false;
  if (shop.status === 'expired' || shop.status === 'terminated') return true;
  if (shop.isLifetime || shop.plan === 'lifetime') return false;
  if (shop.expiryAt) {
    const expMs = new Date(shop.expiryAt).getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) return true;
  } else if (shop.expiryDate && shop.expiryDate !== 'LIFETIME') {
    const expMs = new Date(`${shop.expiryDate}T23:59:59.999Z`).getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) return true;
  }
  return false;
}
