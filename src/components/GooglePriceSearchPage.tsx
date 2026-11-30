import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Home,
  Lock,
  Package,
  RotateCw,
  ScanBarcode,
  Search,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import {
  OnlinePriceFavouriteItem,
  OnlinePriceSearchQueryRecord,
  Product,
  SavedPriceComparisonRecord,
  StoreBranding,
} from '../types/pos';
import { FullScreenPageHeader } from './FullScreenPageHeader';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface GooglePriceSearchPageProps {
  products: Product[];
  branding?: StoreBranding;
  activeShopId?: string;
  canViewCostAndProfit: boolean;
  canEditPrice: boolean;
  initialHistory?: OnlinePriceSearchQueryRecord[];
  initialFavourites?: OnlinePriceFavouriteItem[];
  initialComparisons?: SavedPriceComparisonRecord[];
  onUpdateProduct?: (updated: Product) => { ok: boolean; message?: string };
  onBack?: () => void;
  onBackToHome?: () => void;
  onShowToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface BrowserHistoryEntry {
  url: string;
  query: string;
  label: string;
  timestamp: string;
}

const GOOGLE_HOME_URL = 'https://www.google.com/';

function buildGoogleSearchUrl(rawQuery: string): string {
  const clean = rawQuery.trim();
  if (!clean) return GOOGLE_HOME_URL;
  return `https://www.google.com/search?q=${encodeURIComponent(clean)}`;
}

function normalizeAddressInputToGoogleUrl(rawInput: string): { url: string; query: string; label: string } {
  const clean = rawInput.trim();
  if (!clean || clean.toLowerCase() === 'https://www.google.com' || clean.toLowerCase() === 'https://www.google.com/' || clean.toLowerCase() === 'www.google.com' || clean.toLowerCase() === 'google.com') {
    return {
      url: GOOGLE_HOME_URL,
      query: '',
      label: 'Google Homepage',
    };
  }
  try {
    if (/^https?:\/\//i.test(clean)) {
      const parsed = new URL(clean);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname === 'google.com' || hostname.endsWith('.google.com')) {
        const qParam = (parsed.searchParams.get('q') || '').trim();
        return {
          url: parsed.toString(),
          query: qParam,
          label: qParam || 'Google.com',
        };
      }
    }
  } catch {
    // Treat plain text as a Google search query
  }
  return {
    url: buildGoogleSearchUrl(clean),
    query: clean,
    label: clean,
  };
}

export const GooglePriceSearchPage: React.FC<GooglePriceSearchPageProps> = ({
  products,
  branding,
  onBack,
  onBackToHome,
  onShowToast,
}) => {
  const [browserHistory, setBrowserHistory] = useState<BrowserHistoryEntry[]>([
    {
      url: GOOGLE_HOME_URL,
      query: '',
      label: 'Google Homepage',
      timestamp: new Date().toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const [addressInput, setAddressInput] = useState(GOOGLE_HOME_URL);
  const [searchQuery, setSearchQuery] = useState('');
  const [productFilterText, setProductFilterText] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [showEmbeddedFrame, setShowEmbeddedFrame] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const currentEntry = browserHistory[historyIndex] || browserHistory[0];
  const activeGoogleUrl = searchQuery.trim() ? buildGoogleSearchUrl(searchQuery) : currentEntry.url;

  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < browserHistory.length - 1;

  const pushBrowserEntry = (entry: { url: string; query: string; label: string }) => {
    const stamped: BrowserHistoryEntry = {
      ...entry,
      timestamp: new Date().toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' }),
    };
    setBrowserHistory((prev) => {
      const sliced = prev.slice(0, historyIndex + 1);
      const next = [...sliced, stamped].slice(-30);
      setHistoryIndex(next.length - 1);
      return next;
    });
    setAddressInput(entry.url);
    setSearchQuery(entry.query);
  };

  const handleHistoryBack = () => {
    if (!canGoBack) return;
    const nextIdx = historyIndex - 1;
    const target = browserHistory[nextIdx];
    setHistoryIndex(nextIdx);
    setAddressInput(target.url);
    setSearchQuery(target.query);
  };

  const handleHistoryForward = () => {
    if (!canGoForward) return;
    const nextIdx = historyIndex + 1;
    const target = browserHistory[nextIdx];
    setHistoryIndex(nextIdx);
    setAddressInput(target.url);
    setSearchQuery(target.query);
  };

  const handleBrowserRefresh = () => {
    setRefreshCount((c) => c + 1);
    onShowToast?.('Google.com browser view refreshed.', 'info');
  };

  const handleBrowserHome = () => {
    pushBrowserEntry({
      url: GOOGLE_HOME_URL,
      query: '',
      label: 'Google Homepage',
    });
  };

  const handleAddressFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const resolved = normalizeAddressInputToGoogleUrl(addressInput);
    pushBrowserEntry(resolved);
    if (!resolved.query) {
      e.preventDefault();
      return;
    }
    // Native form submission opens real https://www.google.com/search?q=... in Chrome/new tab cleanly
  };

  const handleCentralSearchSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const clean = searchQuery.trim();
    if (!clean) {
      e.preventDefault();
      handleBrowserHome();
      return;
    }
    pushBrowserEntry({
      url: buildGoogleSearchUrl(clean),
      query: clean,
      label: clean,
    });
  };

  const handleBarcodeScanned = (scannedCode: string) => {
    const clean = scannedCode.trim();
    if (!clean) return;
    const url = buildGoogleSearchUrl(clean);
    pushBrowserEntry({
      url,
      query: clean,
      label: `Barcode: ${clean}`,
    });
    onShowToast?.(`Barcode ${clean} loaded for real Google.com search.`, 'success');
  };

  const handleSelectStoreProduct = (product: Product) => {
    const q = product.barcode ? `${product.name} ${product.barcode}` : product.name;
    const url = buildGoogleSearchUrl(q);
    pushBrowserEntry({
      url,
      query: q,
      label: product.name,
    });
  };

  // Read-only quick filter for store products so shop owner can look up any shop item on real Google.com
  const matchingStoreProducts = useMemo(() => {
    const needle = productFilterText.trim().toLowerCase();
    if (!needle) return products.slice(0, 8);
    return products
      .filter(
        (p) =>
          p.name?.toLowerCase().includes(needle) ||
          (p.barcode && p.barcode.toLowerCase().includes(needle)) ||
          (p.sku && p.sku.toLowerCase().includes(needle)) ||
          p.id.toLowerCase().includes(needle)
      )
      .slice(0, 12);
  }, [products, productFilterText]);

  const returnToPos = onBack || onBackToHome;

  return (
    <div
      data-testid="google-price-search-page"
      className="flex-1 min-h-[100dvh] bg-slate-100 text-slate-900 flex flex-col font-sans pb-20 lg:pb-6"
    >
      <FullScreenPageHeader
        title="Google Online Price Search"
        urduTitle="اصلی گوگل سرچ (Google.com)"
        subtitle="Real Google.com Browser Experience · Check Live Product & Market Prices"
        icon={<Globe className="w-4 h-4" />}
        storeName={branding?.storeName || 'WAQAS MART'}
        onBack={onBack}
        onBackToHome={onBackToHome}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <ScanBarcode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Scan Barcode</span>
            </button>
            {returnToPos && (
              <button
                type="button"
                onClick={returnToPos}
                data-testid="back-to-pos-btn"
                className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/25 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to WAQAS POS SOFTWARE</span>
              </button>
            )}
          </div>
        }
      />

      <div className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4 flex-1 flex flex-col">
        {!isOnline && (
          <div
            role="status"
            className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 flex items-start gap-3 text-amber-950 shadow-xs"
          >
            <WifiOff className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs space-y-0.5">
              <p className="font-black">
                Internet Connection Required for Google Live Search (Currently Offline)
              </p>
              <p className="text-amber-900">
                Opening google.com requires internet access. Your offline shop products below remain viewable, and POS Billing, Stock, Expiry Reports, and Udhaar continue working normally without internet.
              </p>
            </div>
          </div>
        )}

        {/* CHROME-STYLE BROWSER WINDOW SHELL */}
        <section
          aria-label="Real Google.com Browser"
          className="bg-white rounded-2xl border border-slate-300 shadow-sm overflow-hidden flex flex-col flex-1"
        >
          {/* Browser Tab Strip */}
          <div className="bg-slate-200/90 border-b border-slate-300 px-3 pt-2 flex items-end justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="hidden sm:flex items-center gap-1.5 pb-2 pr-2">
                <span className="w-3 h-3 rounded-full bg-red-400 inline-block" />
                <span className="w-3 h-3 rounded-full bg-amber-400 inline-block" />
                <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" />
              </div>

              <div className="bg-white border border-b-0 border-slate-300 rounded-t-xl px-3.5 py-2 flex items-center gap-2 max-w-[260px] sm:max-w-xs shadow-2xs">
                <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                  G
                </span>
                <span className="text-xs font-bold text-slate-800 truncate">
                  {searchQuery.trim() ? `${searchQuery.trim()} - Google Search` : 'Google — https://www.google.com/'}
                </span>
              </div>
            </div>

            <a
              href={activeGoogleUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="open-real-google-tab-btn"
              className="mb-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <span>Open in Chrome</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* Chrome Address & Navigation Toolbar */}
          <div className="bg-slate-50 border-b border-slate-200 px-2.5 sm:px-4 py-2.5 flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
            {/* Back / Forward / Refresh / Home Controls */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleHistoryBack}
                disabled={!canGoBack}
                aria-label="Browser Back"
                title="Back"
                className="min-h-[38px] min-w-[38px] rounded-full bg-white hover:bg-slate-200 disabled:opacity-40 border border-slate-300 text-slate-700 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleHistoryForward}
                disabled={!canGoForward}
                aria-label="Browser Forward"
                title="Forward"
                className="min-h-[38px] min-w-[38px] rounded-full bg-white hover:bg-slate-200 disabled:opacity-40 border border-slate-300 text-slate-700 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleBrowserRefresh}
                aria-label="Browser Refresh"
                title="Refresh"
                className="min-h-[38px] min-w-[38px] rounded-full bg-white hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleBrowserHome}
                aria-label="Google Homepage"
                title="Google Home (https://www.google.com/)"
                className="min-h-[38px] min-w-[38px] rounded-full bg-white hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Home className="w-4 h-4" />
              </button>
            </div>

            {/* Real HTTPS Google.com Omnibox Form */}
            <form
              action="https://www.google.com/search"
              method="GET"
              target="_blank"
              onSubmit={handleAddressFormSubmit}
              className="flex-1 flex items-center gap-2"
            >
              <div className="flex-1 flex items-center bg-white border border-slate-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20 rounded-full px-3 min-h-[40px] shadow-inner">
                <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0 mr-2" />
                <input
                  type="text"
                  value={addressInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAddressInput(val);
                    const normalized = normalizeAddressInputToGoogleUrl(val);
                    setSearchQuery(normalized.query);
                  }}
                  aria-label="Google address and search bar"
                  placeholder="https://www.google.com/ or type product name, barcode, brand, model..."
                  className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm font-medium text-slate-800 focus:outline-none"
                />
                <input type="hidden" name="q" value={searchQuery.trim() || addressInput.trim()} />
                {addressInput && addressInput !== GOOGLE_HOME_URL && (
                  <button
                    type="button"
                    onClick={handleBrowserHome}
                    aria-label="Reset to https://www.google.com/"
                    className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="min-h-[40px] px-3 rounded-full bg-white hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Scan barcode to search on Google.com"
              >
                <ScanBarcode className="w-4 h-4 text-emerald-700" />
                <span className="hidden sm:inline">Scan</span>
              </button>

              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Go</span>
              </button>
            </form>
          </div>

          {/* MAIN GOOGLE.COM REAL EXPERIENCE AREA */}
          <div className="p-4 sm:p-8 flex-1 flex flex-col justify-between gap-6 bg-white">
            {/* Real Google Homepage Search Experience */}
            <div className="max-w-2xl w-full mx-auto text-center space-y-5 pt-2 sm:pt-6">
              <div className="select-none space-y-1">
                <div
                  aria-label="Google"
                  className="text-4xl sm:text-5xl font-black tracking-tight inline-flex items-center justify-center"
                >
                  <span className="text-[#4285F4]">G</span>
                  <span className="text-[#EA4335]">o</span>
                  <span className="text-[#FBBC05]">o</span>
                  <span className="text-[#4285F4]">g</span>
                  <span className="text-[#34A853]">l</span>
                  <span className="text-[#EA4335]">e</span>
                </div>
                <p className="text-xs sm:text-sm font-medium text-slate-500">
                  Direct Real Google Search · <span className="font-mono text-slate-700">https://www.google.com/</span>
                </p>
              </div>

              {/* Native form submitting directly to real https://www.google.com/search */}
              <form
                action="https://www.google.com/search"
                method="GET"
                target="_blank"
                onSubmit={handleCentralSearchSubmit}
                className="space-y-4"
              >
                <div className="flex items-center bg-white border border-slate-300 hover:border-slate-400 focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/15 rounded-full px-4 min-h-[50px] shadow-sm transition-all">
                  <Search className="w-5 h-5 text-slate-400 shrink-0 mr-3" />
                  <input
                    type="text"
                    name="q"
                    data-testid="price-search-input"
                    value={searchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSearchQuery(val);
                      setAddressInput(val.trim() ? buildGoogleSearchUrl(val) : GOOGLE_HOME_URL);
                    }}
                    placeholder="Search Google for any product, barcode, brand, model, or Pakistani store price..."
                    className="flex-1 min-w-0 bg-transparent text-sm sm:text-base font-medium text-slate-900 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={handleBrowserHome}
                      aria-label="Clear search"
                      className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsScannerOpen(true)}
                    aria-label="Scan barcode"
                    className="ml-1 p-2 rounded-full hover:bg-slate-100 text-emerald-700 cursor-pointer"
                    title="Scan Barcode"
                  >
                    <ScanBarcode className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="submit"
                    data-testid="price-search-submit-btn"
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1a73e8] hover:bg-[#1557b0] text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-xs transition-colors"
                  >
                    <Search className="w-4 h-4" />
                    <span>Google Search</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>

                  <a
                    href={GOOGLE_HOME_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="google-homepage-link"
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors"
                  >
                    <Globe className="w-4 h-4 text-blue-600" />
                    <span>Open https://www.google.com/</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>

                  {searchQuery.trim() && (
                    <a
                      href={buildGoogleSearchUrl(`${searchQuery.trim()} price in pakistan`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>Search Pakistan Prices on Google.com</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </form>

              {/* Session Browser History Chips */}
              {browserHistory.length > 1 && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                  <span className="text-[11px] font-bold text-slate-400 mr-1">Session Tabs:</span>
                  {browserHistory.slice(-6).map((item, idx) => (
                    <a
                      key={`${item.url}-${idx}`}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setAddressInput(item.url);
                        setSearchQuery(item.query);
                      }}
                      className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-200 text-[11px] font-semibold text-slate-700 transition-colors"
                    >
                      {item.label}
                    </a>
                  ))}
                </div>
              )}

              {/* Optional Embedded Frame Toggle for custom WebView/Desktop Shells */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowEmbeddedFrame((v) => !v)}
                  className="text-xs font-bold text-slate-500 hover:text-blue-700 underline cursor-pointer"
                >
                  {showEmbeddedFrame ? 'Hide Embedded WebView Frame' : 'Try Embedded Google.com WebView Frame'}
                </button>
                {showEmbeddedFrame && (
                  <div className="mt-3 rounded-xl border border-slate-300 overflow-hidden bg-slate-50 text-left">
                    <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                      <span>
                        Standard web browsers block embedding <strong>google.com</strong> inside an iframe due to Google&apos;s security policy (<span className="font-mono">X-Frame-Options</span>). If blank, click Open in Chrome.
                      </span>
                      <a
                        href={activeGoogleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold text-blue-700 hover:underline flex items-center gap-1"
                      >
                        <span>Open in Chrome</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <iframe
                      key={`${activeGoogleUrl}-${refreshCount}`}
                      src={activeGoogleUrl}
                      title="Google.com Live Browser View"
                      className="w-full h-[460px] bg-white border-0"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* READ-ONLY STORE PRODUCT PICKER TO LAUNCH REAL GOOGLE SEARCHES QUICKLY */}
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-emerald-700 shrink-0" />
                  <div>
                    <h3 className="text-xs sm:text-sm font-black text-slate-800">
                      Quick-Search Your Shop Products on Google.com (Read-Only)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Tap any store item to pre-fill the Google search bar or open its real Google search immediately.
                    </p>
                  </div>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={productFilterText}
                    onChange={(e) => setProductFilterText(e.target.value)}
                    placeholder="Filter shop product, barcode, SKU..."
                    className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-medium text-slate-800 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {matchingStoreProducts.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {matchingStoreProducts.map((p) => {
                    const q = p.barcode ? `${p.name} ${p.barcode}` : p.name;
                    const googleHref = buildGoogleSearchUrl(q);
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl border border-slate-200 bg-slate-50 hover:bg-white p-2.5 flex items-center justify-between gap-2 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectStoreProduct(p)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className="text-xs font-bold text-slate-900 truncate">{p.name}</p>
                          <p className="text-[11px] text-slate-500 truncate tabular-nums">
                            Rs. {Number(p.price || 0).toLocaleString('en-US')}
                            {p.barcode ? ` · ${p.barcode}` : ''}
                          </p>
                        </button>
                        <a
                          href={googleHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Search "${p.name}" on Google.com`}
                          className="min-h-[34px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                        >
                          <span>Google</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-2">
                  No matching store products found for &quot;{productFilterText}&quot;.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Mobile Barcode Camera Scanner Modal */}
      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onBarcodeDetected={handleBarcodeScanned}
        pageContext="price-search"
      />
    </div>
  );
};
