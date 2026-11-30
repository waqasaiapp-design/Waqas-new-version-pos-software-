import {
  DefaultSubscriptionPricing,
  MartRenewalRequest,
  ShopAccount,
  SubscriptionDiscountType,
  SubscriptionExpiryAlertRecord,
  SubscriptionPackageConfig,
  SubscriptionPaymentRecord,
  SubscriptionPlanType,
  SubscriptionPriceHistoryEntry,
} from '../types/pos';
import { safeFetchJson } from './apiClient';
import { updateServerClockOffset } from './authClient';

export interface EffectivePackageItem extends SubscriptionPackageConfig {
  effectivePrice: number;
  isCustomMartPrice: boolean;
}

export interface MySubscriptionStatusResponse {
  success: boolean;
  serverNowMs: number;
  isExpired?: boolean;
  shop: ShopAccount | null;
  packages: EffectivePackageItem[];
  alerts: SubscriptionExpiryAlertRecord[];
  unreadAlertCount: number;
  renewalRequests: MartRenewalRequest[];
  paymentHistory: SubscriptionPaymentRecord[];
  masterAdminContact: {
    name: string;
    whatsapp: string;
    mobile: string;
  };
}

export async function fetchMySubscriptionStatus(): Promise<MySubscriptionStatusResponse> {
  const res = await safeFetchJson<MySubscriptionStatusResponse>('/api/subscription/my-status');
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function markSubscriptionAlertRead(alertId: string = 'all'): Promise<{ success: boolean; markedRead: number }> {
  const res = await safeFetchJson<{ success: boolean; markedRead: number }>(
    `/api/subscription/alerts/${encodeURIComponent(alertId)}/read`,
    {
      method: 'POST',
      body: '{}',
    }
  );
  return res.data;
}

export async function submitMartRenewalRequest(payload: {
  requestedPlan: SubscriptionPlanType;
  requestedHours?: number;
  amountPaid?: number;
  paymentMethod?: string;
  transactionReference?: string;
  paymentDate?: string;
  notes?: string;
}): Promise<{ success: boolean; request: MartRenewalRequest; serverNowMs: number }> {
  const res = await safeFetchJson<{ success: boolean; request: MartRenewalRequest; serverNowMs: number }>(
    '/api/subscription/renewal-requests',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function fetchSuperAdminPackages(): Promise<{
  success: boolean;
  packages: SubscriptionPackageConfig[];
  defaultPricing: DefaultSubscriptionPricing;
  serverNowMs: number;
}> {
  const res = await safeFetchJson<{
    success: boolean;
    packages: SubscriptionPackageConfig[];
    defaultPricing: DefaultSubscriptionPricing;
    serverNowMs: number;
  }>('/api/super-admin/packages');
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function saveSuperAdminPackages(
  packages: Array<Partial<SubscriptionPackageConfig>>
): Promise<{
  success: boolean;
  packages: SubscriptionPackageConfig[];
  defaultPricing: DefaultSubscriptionPricing;
  pricingHistory: SubscriptionPriceHistoryEntry[];
}> {
  const res = await safeFetchJson<{
    success: boolean;
    packages: SubscriptionPackageConfig[];
    defaultPricing: DefaultSubscriptionPricing;
    pricingHistory: SubscriptionPriceHistoryEntry[];
  }>('/api/super-admin/packages', {
    method: 'PUT',
    body: JSON.stringify({ packages }),
  });
  return res.data;
}

export async function updateShopCustomPricing(
  shopId: string,
  payload: {
    customPackagePrices?: Partial<Record<SubscriptionPlanType, number | null | string>>;
    discountType?: SubscriptionDiscountType;
    discountValue?: number;
    notes?: string;
  }
): Promise<{ success: boolean; shop: ShopAccount; pricingHistory: SubscriptionPriceHistoryEntry[] }> {
  const res = await safeFetchJson<{
    success: boolean;
    shop: ShopAccount;
    pricingHistory: SubscriptionPriceHistoryEntry[];
  }>(`/api/super-admin/shops/${encodeURIComponent(shopId)}/custom-pricing`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return res.data;
}

export async function fetchSuperAdminExpiryAlerts(filters?: {
  shopId?: string;
  milestone?: string;
}): Promise<{ success: boolean; alerts: SubscriptionExpiryAlertRecord[]; serverNowMs: number }> {
  const params = new URLSearchParams();
  if (filters?.shopId) params.set('shopId', filters.shopId);
  if (filters?.milestone) params.set('milestone', filters.milestone);
  const qs = params.toString();
  const res = await safeFetchJson<{
    success: boolean;
    alerts: SubscriptionExpiryAlertRecord[];
    serverNowMs: number;
  }>(`/api/super-admin/expiry-alerts${qs ? `?${qs}` : ''}`);
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function fetchSuperAdminRenewalRequests(filters?: {
  status?: string;
  shopId?: string;
}): Promise<{ success: boolean; requests: MartRenewalRequest[]; serverNowMs: number }> {
  const params = new URLSearchParams();
  if (filters?.status) params.set('status', filters.status);
  if (filters?.shopId) params.set('shopId', filters.shopId);
  const qs = params.toString();
  const res = await safeFetchJson<{
    success: boolean;
    requests: MartRenewalRequest[];
    serverNowMs: number;
  }>(`/api/super-admin/renewal-requests${qs ? `?${qs}` : ''}`);
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function approveRenewalRequest(
  requestId: string,
  payload: {
    plan?: SubscriptionPlanType;
    hoursCount?: number;
    agreedPrice?: number;
    discountType?: SubscriptionDiscountType;
    discountValue?: number;
    amountPaid?: number;
    startMode?: 'extend_current' | 'from_now';
    paymentMethod?: string;
    transactionReference?: string;
    reviewNotes?: string;
  }
): Promise<{
  success: boolean;
  request: MartRenewalRequest;
  shop: ShopAccount;
  payment: SubscriptionPaymentRecord;
  receiptNumber: string;
  serverNowMs: number;
}> {
  const res = await safeFetchJson<any>(
    `/api/super-admin/renewal-requests/${encodeURIComponent(requestId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function rejectRenewalRequest(
  requestId: string,
  reviewNotes: string
): Promise<{ success: boolean; request: MartRenewalRequest; serverNowMs: number }> {
  const res = await safeFetchJson<any>(
    `/api/super-admin/renewal-requests/${encodeURIComponent(requestId)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify({ reviewNotes }),
    }
  );
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function terminateMartSubscription(
  identifier: string,
  payload: {
    confirmShopId: string;
    targetStatus?: 'terminated' | 'expired';
    reason?: string;
  }
): Promise<{
  success: boolean;
  shop: ShopAccount;
  message?: string;
  serverNowMs: number;
}> {
  const res = await safeFetchJson<any>(
    `/api/super-admin/shops/${encodeURIComponent(identifier)}/terminate`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}

export async function lookupShopByIdentifier(identifier: string): Promise<{
  success: boolean;
  shop: ShopAccount;
  serverNowMs?: number;
}> {
  const res = await safeFetchJson<any>(
    `/api/super-admin/shops/lookup/${encodeURIComponent(identifier)}`
  );
  if (typeof res.data?.serverNowMs === 'number') {
    updateServerClockOffset(res.data.serverNowMs);
  }
  return res.data;
}
