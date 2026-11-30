import {
  AppLockPublicConfig,
  AppLockTimeoutOption,
  AppLockUnlockMethod,
  DEFAULT_APP_LOCK_PUBLIC_CONFIG,
} from '../types/pos';
import { safeFetchJson } from './apiClient';
import { safeStorageGetJson, safeStorageRemove, safeStorageSetJson } from './safeStorage';
import {
  OfflineLockVerifierRecord,
  computeSha256Hex,
  constantTimeEqualHex,
  generateRandomHexSalt,
  loadAppLockConfigFromIdb,
  loadOfflineLockVerifierIdb,
  removeOfflineLockVerifierIdb,
  saveAppLockConfigToIdb,
  saveOfflineLockVerifierIdb,
} from './offlineDb';

const APP_LOCK_CACHE_PREFIX = 'waqas_pos_applock_cfg_v1_';
const OFFLINE_LOCK_VERIFIER_PREFIX = 'waqas_pos_offline_lock_v1_';

export interface BiometricCapability {
  supported: boolean;
  platformAvailable: boolean;
  label: string;
  reason?: string;
}

export function getCachedAppLockConfig(shopId: string): AppLockPublicConfig | null {
  if (!shopId) return null;
  const cached = safeStorageGetJson<AppLockPublicConfig | null>(
    `${APP_LOCK_CACHE_PREFIX}${shopId}`,
    null
  );
  return cached && typeof cached === 'object' ? { ...DEFAULT_APP_LOCK_PUBLIC_CONFIG, ...cached } : null;
}

export async function hydrateCachedAppLockConfig(shopId: string): Promise<AppLockPublicConfig | null> {
  if (!shopId) return null;
  const local = getCachedAppLockConfig(shopId);
  if (local) return local;
  const fromIdb = await loadAppLockConfigFromIdb(shopId);
  if (fromIdb && typeof fromIdb === 'object') {
    const merged = { ...DEFAULT_APP_LOCK_PUBLIC_CONFIG, ...fromIdb };
    safeStorageSetJson(`${APP_LOCK_CACHE_PREFIX}${shopId}`, merged);
    return merged;
  }
  return null;
}

export function cacheAppLockConfig(shopId: string, config: AppLockPublicConfig): void {
  if (!shopId) return;
  safeStorageSetJson(`${APP_LOCK_CACHE_PREFIX}${shopId}`, config);
  void saveAppLockConfigToIdb(shopId, config);
}

function getVerifierLsKey(shopId: string, method: 'pin' | 'password'): string {
  const scope = (shopId || 'default').trim() || 'default';
  return `${OFFLINE_LOCK_VERIFIER_PREFIX}${scope}_${method}`;
}

export async function persistOfflineLockVerifier(params: {
  shopId: string;
  method: 'pin' | 'password';
  secret: string;
  pinLength?: number;
}): Promise<void> {
  const scope = (params.shopId || 'default').trim() || 'default';
  const cleanSecret = params.method === 'pin' ? params.secret.trim() : params.secret;
  if (!cleanSecret) return;
  const salt = generateRandomHexSalt(16);
  const hash = await computeSha256Hex(`${salt}:${cleanSecret}`);
  const record: OfflineLockVerifierRecord = {
    shopId: scope,
    method: params.method,
    salt,
    hash,
    pinLength: params.pinLength,
    updatedAt: new Date().toISOString(),
    failedAttempts: 0,
    lockedOutUntil: undefined,
  };
  safeStorageSetJson(getVerifierLsKey(scope, params.method), record);
  await saveOfflineLockVerifierIdb(record);
}

export async function clearOfflineLockVerifier(
  shopId: string,
  method: 'pin' | 'password'
): Promise<void> {
  const scope = (shopId || 'default').trim() || 'default';
  safeStorageRemove(getVerifierLsKey(scope, method));
  await removeOfflineLockVerifierIdb(scope, method);
}

async function loadOfflineLockVerifier(
  shopId: string,
  method: 'pin' | 'password'
): Promise<OfflineLockVerifierRecord | null> {
  const scope = (shopId || 'default').trim() || 'default';
  const fromIdb = await loadOfflineLockVerifierIdb(scope, method);
  if (fromIdb?.hash && fromIdb?.salt) return fromIdb;
  const fromLs = safeStorageGetJson<OfflineLockVerifierRecord | null>(
    getVerifierLsKey(scope, method),
    null
  );
  if (fromLs?.hash && fromLs?.salt) return fromLs;
  return null;
}

export async function verifyAppLockSecretLocally(params: {
  method: 'pin' | 'password';
  secret: string;
  shopId?: string;
}): Promise<{ ok: boolean; config?: AppLockPublicConfig; message?: string }> {
  const scope = (params.shopId || 'default').trim() || 'default';
  const verifier = await loadOfflineLockVerifier(scope, params.method);
  const cachedCfg = await hydrateCachedAppLockConfig(scope);

  if (!verifier) {
    return {
      ok: false,
      config: cachedCfg || undefined,
      message: `Offline ${params.method === 'pin' ? 'PIN' : 'Password'} verifier is not cached on this device yet. Connect to internet once and unlock online to enable offline unlock.`,
    };
  }

  const now = Date.now();
  if (verifier.lockedOutUntil) {
    const lockUntilMs = Date.parse(verifier.lockedOutUntil);
    if (!Number.isNaN(lockUntilMs) && lockUntilMs > now) {
      const waitSec = Math.max(1, Math.ceil((lockUntilMs - now) / 1000));
      return {
        ok: false,
        config: cachedCfg || undefined,
        message: `Too many wrong attempts offline. Wait ${waitSec}s and try again.`,
      };
    }
  }

  const candidate = params.method === 'pin' ? (params.secret || '').trim() : String(params.secret || '');
  const candidateHash = await computeSha256Hex(`${verifier.salt}:${candidate}`);
  const matched = constantTimeEqualHex(candidateHash, verifier.hash);

  if (matched) {
    const resetVerifier: OfflineLockVerifierRecord = {
      ...verifier,
      failedAttempts: 0,
      lockedOutUntil: undefined,
      updatedAt: new Date().toISOString(),
    };
    safeStorageSetJson(getVerifierLsKey(scope, params.method), resetVerifier);
    await saveOfflineLockVerifierIdb(resetVerifier);

    const nextCfg: AppLockPublicConfig = {
      ...(cachedCfg || DEFAULT_APP_LOCK_PUBLIC_CONFIG),
      failedAttempts: 0,
      lockedOutUntil: undefined,
    };
    cacheAppLockConfig(scope, nextCfg);
    return { ok: true, config: nextCfg };
  }

  const nextAttempts = (verifier.failedAttempts || 0) + 1;
  const shouldLock = nextAttempts >= 5;
  const lockedUntilIso = shouldLock ? new Date(now + 30 * 1000).toISOString() : undefined;
  const updatedVerifier: OfflineLockVerifierRecord = {
    ...verifier,
    failedAttempts: nextAttempts,
    lockedOutUntil: lockedUntilIso,
  };
  safeStorageSetJson(getVerifierLsKey(scope, params.method), updatedVerifier);
  await saveOfflineLockVerifierIdb(updatedVerifier);

  const nextCfg: AppLockPublicConfig = {
    ...(cachedCfg || DEFAULT_APP_LOCK_PUBLIC_CONFIG),
    failedAttempts: nextAttempts,
    lastFailedAt: new Date().toISOString(),
    lockedOutUntil: lockedUntilIso,
  };
  cacheAppLockConfig(scope, nextCfg);

  return {
    ok: false,
    config: nextCfg,
    message: shouldLock
      ? 'Too many incorrect offline attempts. Wait 30 seconds and try again.'
      : `Incorrect ${params.method === 'pin' ? 'PIN' : 'Password'} (verified offline).`,
  };
}

export function getTimeoutDurationMs(timeout: AppLockTimeoutOption): number {
  switch (timeout) {
    case 'immediate':
      return 0;
    case '30s':
      return 30 * 1000;
    case '1m':
      return 60 * 1000;
    case '5m':
      return 5 * 60 * 1000;
    case '10m':
      return 10 * 60 * 1000;
    case '15m':
      return 15 * 60 * 1000;
    default:
      return 60 * 1000;
  }
}

export function formatTimeoutLabel(timeout: AppLockTimeoutOption): string {
  switch (timeout) {
    case 'immediate':
      return 'Lock Immediately';
    case '30s':
      return '30 Seconds';
    case '1m':
      return '1 Minute';
    case '5m':
      return '5 Minutes';
    case '10m':
      return '10 Minutes';
    case '15m':
      return '15 Minutes';
    default:
      return '1 Minute';
  }
}

export function arrayBufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const norm = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (norm.length % 4)) % 4;
  const binary = atob(norm + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function detectBiometricCapability(): Promise<BiometricCapability> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) {
    return {
      supported: false,
      platformAvailable: false,
      label: 'Unavailable on this browser',
      reason: 'WebAuthn biometric API is not supported by this browser/WebView.',
    };
  }

  if (!window.isSecureContext) {
    return {
      supported: true,
      platformAvailable: false,
      label: 'Requires HTTPS',
      reason: 'Biometric authentication requires HTTPS or localhost.',
    };
  }

  try {
    const fn = window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable;
    const available = typeof fn === 'function' ? await fn.call(window.PublicKeyCredential) : false;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isAndroid = /Android/i.test(ua);
    const isApple = /iPhone|iPad|Macintosh/i.test(ua);
    const isWindows = /Windows/i.test(ua);

    const label = available
      ? isAndroid
        ? 'Android Fingerprint / Biometric Sensor'
        : isApple
        ? 'Touch ID / Face ID'
        : isWindows
        ? 'Windows Hello / Fingerprint'
        : 'Device Biometric / Fingerprint'
      : 'No Device Biometric Sensor Detected';

    return {
      supported: true,
      platformAvailable: Boolean(available),
      label,
      reason: available
        ? undefined
        : 'No platform fingerprint/biometric lock is active on this device. Use PIN or Password.',
    };
  } catch {
    return {
      supported: true,
      platformAvailable: false,
      label: 'Biometric Check Unavailable',
      reason: 'Unable to query platform biometric sensor. PIN and Password remain available.',
    };
  }
}

export async function fetchAppLockStatus(shopId?: string): Promise<{
  config: AppLockPublicConfig;
  canConfigure: boolean;
}> {
  const scope = shopId || 'default';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const cached = await hydrateCachedAppLockConfig(scope);
    if (cached) {
      return { config: cached, canConfigure: false };
    }
  }
  const qs = shopId ? `?shopId=${encodeURIComponent(shopId)}` : '';
  try {
    const res = await safeFetchJson<{
      success: boolean;
      shopId: string;
      canConfigure: boolean;
      config: AppLockPublicConfig;
    }>(`/api/app-lock/status${qs}`);
    if (res.ok && res.data?.success && res.data.config) {
      if (res.data.shopId) cacheAppLockConfig(res.data.shopId, res.data.config);
      return { config: res.data.config, canConfigure: Boolean(res.data.canConfigure) };
    }
  } catch (err) {
    const cached = await hydrateCachedAppLockConfig(scope);
    if (cached) {
      return { config: cached, canConfigure: false };
    }
    throw err;
  }
  throw new Error('Could not load App Lock configuration.');
}

export async function updateAppLockSettings(
  payload: Partial<{
    enabled: boolean;
    autoLockTimeout: AppLockTimeoutOption;
    defaultUnlockMethod: AppLockUnlockMethod;
    requireAuthOnExit: boolean;
    requireAuthOnReopen: boolean;
    resetFailedAttempts: boolean;
  }>,
  shopId?: string
): Promise<AppLockPublicConfig> {
  const res = await safeFetchJson<{ success: boolean; config: AppLockPublicConfig; message?: string }>(
    '/api/app-lock/settings',
    {
      method: 'POST',
      body: JSON.stringify({ ...payload, shopId }),
    }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Unable to save App Lock settings.');
  }
  if (shopId) cacheAppLockConfig(shopId, res.data.config);
  return res.data.config;
}

export async function saveAppLockPin(params: {
  currentPin?: string;
  pin?: string;
  confirmPin?: string;
  remove?: boolean;
  shopId?: string;
}): Promise<{ config: AppLockPublicConfig; message: string }> {
  const res = await safeFetchJson<{
    success: boolean;
    config: AppLockPublicConfig;
    message?: string;
  }>('/api/app-lock/pin', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Unable to update App Lock PIN.');
  }
  const scope = params.shopId || 'default';
  cacheAppLockConfig(scope, res.data.config);
  if (params.remove) {
    await clearOfflineLockVerifier(scope, 'pin');
  } else if (params.pin) {
    await persistOfflineLockVerifier({
      shopId: scope,
      method: 'pin',
      secret: params.pin,
      pinLength: res.data.config.pinLength || params.pin.trim().length,
    });
  }
  return { config: res.data.config, message: res.data.message || 'PIN updated.' };
}

export async function saveAppLockPassword(params: {
  currentPassword?: string;
  password?: string;
  confirmPassword?: string;
  remove?: boolean;
  shopId?: string;
}): Promise<{ config: AppLockPublicConfig; message: string }> {
  const res = await safeFetchJson<{
    success: boolean;
    config: AppLockPublicConfig;
    message?: string;
  }>('/api/app-lock/password', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Unable to update App Lock Password.');
  }
  const scope = params.shopId || 'default';
  cacheAppLockConfig(scope, res.data.config);
  if (params.remove) {
    await clearOfflineLockVerifier(scope, 'password');
  } else if (params.password) {
    await persistOfflineLockVerifier({
      shopId: scope,
      method: 'password',
      secret: params.password,
    });
  }
  return { config: res.data.config, message: res.data.message || 'Password updated.' };
}

export async function verifyAppLockSecret(params: {
  method: 'pin' | 'password';
  secret: string;
  context: 'unlock' | 'exit';
  shopId?: string;
}): Promise<{ ok: boolean; config?: AppLockPublicConfig; message?: string }> {
  const scope = params.shopId || 'default';

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return verifyAppLockSecretLocally({
      method: params.method,
      secret: params.secret,
      shopId: scope,
    });
  }

  try {
    const res = await safeFetchJson<{
      success: boolean;
      config?: AppLockPublicConfig;
      message?: string;
    }>('/api/app-lock/verify', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    if (res.data?.config && params.shopId) {
      cacheAppLockConfig(params.shopId, res.data.config);
    }
    if (res.ok && res.data?.success) {
      await persistOfflineLockVerifier({
        shopId: scope,
        method: params.method,
        secret: params.secret,
        pinLength: res.data?.config?.pinLength,
      });
    }
    return {
      ok: Boolean(res.ok && res.data?.success),
      config: res.data?.config,
      message: res.data?.message,
    };
  } catch (err: any) {
    // Offline fallback ONLY when network/server is unreachable or returning HTML interstitials
    if (!err?.status || err?.status === 0 || err?.isHtmlResponse) {
      return verifyAppLockSecretLocally({
        method: params.method,
        secret: params.secret,
        shopId: scope,
      });
    }
    return {
      ok: false,
      message: err?.message || 'Incorrect authentication credentials.',
    };
  }
}

export async function recoverAppLockWithAccountPassword(params: {
  accountPassword: string;
  newPin?: string;
  confirmNewPin?: string;
  disableAppLock?: boolean;
  shopId?: string;
}): Promise<{ config: AppLockPublicConfig; message: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Account password recovery requires an internet connection. Use your cached PIN or Password offline.');
  }
  const res = await safeFetchJson<{
    success: boolean;
    config: AppLockPublicConfig;
    message?: string;
  }>('/api/app-lock/recover', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Recovery verification failed.');
  }
  const scope = params.shopId || 'default';
  cacheAppLockConfig(scope, res.data.config);
  if (params.disableAppLock) {
    await clearOfflineLockVerifier(scope, 'pin');
    await clearOfflineLockVerifier(scope, 'password');
  } else if (params.newPin) {
    await persistOfflineLockVerifier({
      shopId: scope,
      method: 'pin',
      secret: params.newPin,
      pinLength: res.data.config.pinLength || params.newPin.trim().length,
    });
  }
  return { config: res.data.config, message: res.data.message || 'Recovered cleanly.' };
}

export async function registerPlatformBiometric(params: {
  deviceLabel?: string;
  authenticatorType?: string;
  shopId?: string;
}): Promise<{ config: AppLockPublicConfig; message: string }> {
  const cap = await detectBiometricCapability();
  if (!cap.supported || !cap.platformAvailable) {
    throw new Error(cap.reason || 'Biometric authenticator is not available on this device.');
  }

  const optRes = await safeFetchJson<{
    success: boolean;
    challengeId: string;
    options: {
      challenge: string;
      rp: { name: string; id: string };
      user: { id: string; name: string; displayName: string };
      pubKeyCredParams: PublicKeyCredentialParameters[];
      timeout: number;
      attestation?: AttestationConveyancePreference;
      authenticatorSelection?: AuthenticatorSelectionCriteria;
      excludeCredentials?: Array<{ id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }>;
    };
    message?: string;
  }>('/api/app-lock/webauthn/register-options', {
    method: 'POST',
    body: JSON.stringify({ shopId: params.shopId }),
  });

  if (!optRes.ok || !optRes.data?.success) {
    throw new Error(optRes.data?.message || 'Failed to prepare biometric registration.');
  }

  const { challengeId, options } = optRes.data;
  const publicKeyOptions: PublicKeyCredentialCreationOptions = {
    challenge: base64UrlToUint8Array(options.challenge) as BufferSource,
    rp: options.rp,
    user: {
      id: base64UrlToUint8Array(options.user.id) as BufferSource,
      name: options.user.name,
      displayName: options.user.displayName,
    },
    pubKeyCredParams: options.pubKeyCredParams,
    timeout: options.timeout || 60000,
    attestation: options.attestation || 'none',
    authenticatorSelection: options.authenticatorSelection || {
      authenticatorAttachment: 'platform',
      residentKey: 'preferred',
      userVerification: 'required',
    },
    excludeCredentials: (options.excludeCredentials || []).map((c) => ({
      id: base64UrlToUint8Array(c.id) as BufferSource,
      type: 'public-key',
      transports: c.transports,
    })),
  };

  let created: Credential | null = null;
  try {
    created = await navigator.credentials.create({ publicKey: publicKeyOptions });
  } catch (err: any) {
    if (err?.name === 'NotAllowedError') {
      throw new Error('Fingerprint / Biometric prompt was cancelled or timed out.');
    }
    if (err?.name === 'InvalidStateError') {
      throw new Error('This device biometric authenticator is already registered.');
    }
    throw new Error(err?.message || 'Biometric registration failed on this device.');
  }

  if (!created || !(created instanceof PublicKeyCredential)) {
    throw new Error('No biometric credential was created.');
  }

  const attResp = created.response as AuthenticatorAttestationResponse;
  let publicKeySpkiBase64: string | undefined;
  let publicKeyAlgorithm: number | undefined;
  let authenticatorData: string | undefined;
  let transports: string[] | undefined;

  try {
    if (typeof attResp.getPublicKey === 'function') {
      const pk = attResp.getPublicKey();
      if (pk) publicKeySpkiBase64 = uint8ArrayToBase64(new Uint8Array(pk));
    }
    if (typeof attResp.getPublicKeyAlgorithm === 'function') {
      publicKeyAlgorithm = attResp.getPublicKeyAlgorithm();
    }
    if (typeof attResp.getAuthenticatorData === 'function') {
      const ad = attResp.getAuthenticatorData();
      if (ad) authenticatorData = arrayBufferToBase64Url(ad);
    }
    if (typeof attResp.getTransports === 'function') {
      transports = attResp.getTransports();
    }
  } catch {}

  const verifyRes = await safeFetchJson<{
    success: boolean;
    config: AppLockPublicConfig;
    message?: string;
  }>('/api/app-lock/webauthn/register-verify', {
    method: 'POST',
    body: JSON.stringify({
      shopId: params.shopId,
      challengeId,
      deviceLabel: params.deviceLabel || cap.label,
      authenticatorType: params.authenticatorType || cap.label,
      credential: {
        id: created.id,
        rawId: arrayBufferToBase64Url(created.rawId),
        type: created.type,
        response: {
          clientDataJSON: arrayBufferToBase64Url(attResp.clientDataJSON),
          attestationObject: arrayBufferToBase64Url(attResp.attestationObject),
          authenticatorData,
          publicKeySpkiBase64,
          publicKeyAlgorithm,
          transports,
        },
      },
    }),
  });

  if (!verifyRes.ok || !verifyRes.data?.success) {
    throw new Error(verifyRes.data?.message || 'Biometric registration verification failed.');
  }
  if (params.shopId) cacheAppLockConfig(params.shopId, verifyRes.data.config);
  return {
    config: verifyRes.data.config,
    message: verifyRes.data.message || 'Biometric registered.',
  };
}

export async function removePlatformBiometric(
  credId: string,
  shopId?: string
): Promise<AppLockPublicConfig> {
  const qs = shopId ? `?shopId=${encodeURIComponent(shopId)}` : '';
  const res = await safeFetchJson<{ success: boolean; config: AppLockPublicConfig; message?: string }>(
    `/api/app-lock/webauthn/${encodeURIComponent(credId)}${qs}`,
    { method: 'DELETE' }
  );
  if (!res.ok || !res.data?.success) {
    throw new Error(res.data?.message || 'Could not remove biometric authenticator.');
  }
  if (shopId) cacheAppLockConfig(shopId, res.data.config);
  return res.data.config;
}

export async function authenticateWithBiometric(params: {
  context: 'unlock' | 'exit';
  shopId?: string;
}): Promise<{ ok: boolean; config?: AppLockPublicConfig; message?: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      message: 'Device is offline. Biometric WebAuthn requires server challenge — please unlock with your PIN or Password offline.',
    };
  }
  const cap = await detectBiometricCapability();
  if (!cap.supported || !cap.platformAvailable) {
    return { ok: false, message: cap.reason || 'Biometric sensor unavailable on this device.' };
  }

  try {
    const optRes = await safeFetchJson<{
      success: boolean;
      challengeId: string;
      options: {
        challenge: string;
        rpId: string;
        timeout: number;
        userVerification: UserVerificationRequirement;
        allowCredentials: Array<{ id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }>;
      };
      message?: string;
    }>('/api/app-lock/webauthn/auth-options', {
      method: 'POST',
      body: JSON.stringify({ shopId: params.shopId }),
    });

    if (!optRes.ok || !optRes.data?.success) {
      return { ok: false, message: optRes.data?.message || 'No registered biometric device found.' };
    }

    const { challengeId, options } = optRes.data;
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToUint8Array(options.challenge) as BufferSource,
        rpId: options.rpId,
        timeout: options.timeout || 60000,
        userVerification: 'required',
        allowCredentials: (options.allowCredentials || []).map((c) => ({
          id: base64UrlToUint8Array(c.id) as BufferSource,
          type: 'public-key',
          transports: c.transports,
        })),
      },
    });

    if (!assertion || !(assertion instanceof PublicKeyCredential)) {
      return { ok: false, message: 'Biometric authentication cancelled.' };
    }

    const resp = assertion.response as AuthenticatorAssertionResponse;
    const verifyRes = await safeFetchJson<{
      success: boolean;
      config?: AppLockPublicConfig;
      message?: string;
    }>('/api/app-lock/webauthn/auth-verify', {
      method: 'POST',
      body: JSON.stringify({
        shopId: params.shopId,
        context: params.context,
        challengeId,
        credential: {
          id: assertion.id,
          rawId: arrayBufferToBase64Url(assertion.rawId),
          type: assertion.type,
          response: {
            clientDataJSON: arrayBufferToBase64Url(resp.clientDataJSON),
            authenticatorData: arrayBufferToBase64Url(resp.authenticatorData),
            signature: arrayBufferToBase64Url(resp.signature),
            userHandle: resp.userHandle ? arrayBufferToBase64Url(resp.userHandle) : null,
          },
        },
      }),
    });

    if (verifyRes.data?.config && params.shopId) {
      cacheAppLockConfig(params.shopId, verifyRes.data.config);
    }

    return {
      ok: Boolean(verifyRes.ok && verifyRes.data?.success),
      config: verifyRes.data?.config,
      message: verifyRes.data?.message,
    };
  } catch (err: any) {
    if (err?.name === 'NotAllowedError') {
      return { ok: false, message: 'Fingerprint prompt cancelled or failed. Try again or use PIN/Password.' };
    }
    return { ok: false, message: err?.message || 'Fingerprint verification failed.' };
  }
}
