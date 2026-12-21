/**
 * Umami tracking, virtual pageview reporting, and footer counter runtime for Starlight Folio.
 *
 * Lifecycle & performance guarantees (aligned with BrushUp `1625bd1` & `d724e0f`):
 * - Shared script loader (`scheduleFolioAnalytics`) is used by both `Footer.astro` and
 *   standalone shells (`FullscreenShell.astro`), injecting tracking scripts (`script.js`,
 *   `recorder.js`, etc.) at most once per session after `window.load` + browser idle
 *   (`requestIdleCallback` with `setTimeout` fallback) while honoring
 *   `localStorage.getItem("umami.disabled") === "1"`.
 * - Virtual pageview reporting (`trackFolioPageview`) captures query-parameter state changes
 *   after `history.replaceState` (e.g. MindMap workbench structure/theme switching),
 *   auto-deduplicating against initial load and `astro:page-load` and flushing queued hits
 *   once `script.js` finishes idle loading.
 * - Footer counters (Views + Online / past-hour visitors) fetch **once immediately**
 *   upon entering a page and NEVER poll or dynamically refresh afterward.
 * - `umami.disabled === "1"` only suppresses tracking script injection and virtual pageview
 *   reporting; public read-only footer counters still render cleanly.
 * - Idempotent single-mount lifecycle prevents double-mount abort races across
 *   initial load and Astro View Transitions (`astro:page-load` / `astro:before-swap`).
 * - Umami v2 (`{ value }`) and v3 (bare number) response compatibility, falling
 *   back cleanly to the stable `"—"` placeholder.
 */

type UmamiShareResponse = {
  shareId?: unknown;
  shareType?: unknown;
  websiteId?: unknown;
  token?: unknown;
};

type UmamiStatsResponse = {
  pageviews?: unknown;
  visitors?: unknown;
};

type UmamiPayload = Record<string, unknown>;

type UmamiApi = {
  track: {
    (payload?: UmamiPayload | ((props: UmamiPayload) => UmamiPayload)): void;
    (eventName: string, eventData?: Record<string, string | number | boolean>): void;
  };
};

type FolioUmamiWindow = Window & {
  umami?: UmamiApi;
  __folioUmamiLastUrl?: string;
  __folioUmamiPendingPageview?: { url: string; title: string } | null;
  __folioUmamiPageLoadBound?: boolean;
  requestIdleCallback?: (cb: IdleRequestCallback, opts?: IdleRequestOptions) => number;
};

interface CachedStats {
  pageviews: string;
  online: string;
  ts: number;
}

const ROOT_SELECTOR = "[data-folio-analytics]";
const PAGEVIEWS_SELECTOR = "[data-umami-pageviews]";
const ONLINE_SELECTOR = "[data-umami-online]";
const HOUR_MS = 60 * 60 * 1000;
const IDLE_TIMEOUT_MS = 2_000;
const FALLBACK_DELAY_MS = 1_200;
const PLACEHOLDER = "—";
const CACHE_PREFIX = "folio-umami:";

const memoryCache = new Map<string, CachedStats>();
const scheduledScriptKeys = new Set<string>();
let lifecycleBound = false;
let activeRoot: HTMLElement | null = null;
let cleanupCurrent: (() => void) | undefined;

export function isAnalyticsDisabled(): boolean {
  try {
    return window.localStorage.getItem("umami.disabled") === "1";
  } catch {
    return false;
  }
}

function currentLocationUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function normalizeTrackUrl(url?: string): string {
  if (!url) return currentLocationUrl();
  try {
    const parsed = new URL(url, window.location.origin);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function sendPageviewNow(url: string, title: string): boolean {
  const w = window as FolioUmamiWindow;
  const tracker = w.umami;
  if (!tracker || typeof tracker.track !== "function") return false;
  if (w.__folioUmamiLastUrl === url) return true;
  w.__folioUmamiLastUrl = url;
  tracker.track(props => ({
    ...props,
    url,
    title,
  }));
  return true;
}

/**
 * Reports a virtual pageview (including query string) to Umami — solves interactive
 * state updates via `history.replaceState` that Umami's auto-tracker does not observe.
 *
 * - Auto-deduplicates against initial page load and ClientRouter `astro:page-load`.
 * - Queues the latest virtual PV if `script.js` has not yet finished idle-loading,
 *   and flushes it upon `script.js` load.
 * - No-op when `localStorage.getItem("umami.disabled") === "1"`.
 */
export function trackFolioPageview(url?: string, title?: string): void {
  if (typeof window === "undefined" || isAnalyticsDisabled()) return;
  const w = window as FolioUmamiWindow;
  const targetUrl = normalizeTrackUrl(url);
  const targetTitle = title ?? document.title;

  if (w.__folioUmamiLastUrl === undefined) {
    w.__folioUmamiLastUrl = currentLocationUrl();
  }
  if (targetUrl === w.__folioUmamiLastUrl) return;

  if (!sendPageviewNow(targetUrl, targetTitle)) {
    w.__folioUmamiPendingPageview = { url: targetUrl, title: targetTitle };
  }
}

export function extractUmamiMetric(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === "object" && "value" in raw) {
    const val = (raw as { value?: unknown }).value;
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return null;
}

export function formatCompactCount(value: unknown): string {
  const num = extractUmamiMetric(value);
  if (num === null) return "";
  if (num === 0) return "0";

  const suffixes = ["", "k", "m", "b", "t"];
  let scaled = Math.abs(num);
  let suffixIndex = 0;

  while (scaled >= 1000 && suffixIndex < suffixes.length - 1) {
    scaled /= 1000;
    suffixIndex += 1;
  }

  const decimalsForScaled = (n: number) => (n >= 100 ? 0 : n >= 10 ? 1 : 2);
  let decimals = decimalsForScaled(scaled);
  let rounded = Number(scaled.toFixed(decimals));

  if (rounded >= 1000 && suffixIndex < suffixes.length - 1) {
    scaled = rounded / 1000;
    suffixIndex += 1;
    decimals = decimalsForScaled(scaled);
    rounded = Number(scaled.toFixed(decimals));
  }

  let formatted = decimals
    ? rounded.toFixed(decimals).replace(/\.?0+$/, "")
    : String(Math.round(rounded));

  if (!formatted) formatted = "0";
  if (formatted.length > 4) formatted = String(Math.round(rounded));
  if (num < 0) formatted = `-${formatted}`;

  return `${formatted}${suffixes[suffixIndex]}`;
}

function readCache(key: string, ttlMs: number): CachedStats | null {
  if (ttlMs <= 0) return null;
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && now - mem.ts < ttlMs) return mem;

  try {
    const raw = window.sessionStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedStats>;
    if (
      typeof parsed.pageviews === "string" &&
      typeof parsed.online === "string" &&
      typeof parsed.ts === "number" &&
      now - parsed.ts < ttlMs
    ) {
      const entry: CachedStats = {
        pageviews: parsed.pageviews,
        online: parsed.online,
        ts: parsed.ts,
      };
      memoryCache.set(key, entry);
      return entry;
    }
  } catch {
    // Ignore storage read failures (private browsing / quota).
  }
  return null;
}

function writeCache(key: string, entry: CachedStats, ttlMs: number): void {
  if (ttlMs <= 0) return;
  memoryCache.set(key, entry);
  try {
    window.sessionStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore storage write failures.
  }
}

function parseScripts(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === "string" && s.length > 0);
  } catch {
    return [];
  }
}

function injectTrackingScripts(scripts: string[], websiteId: string): void {
  if (scripts.length === 0 || isAnalyticsDisabled()) return;
  const w = window as FolioUmamiWindow;

  for (const src of scripts) {
    const alreadyPresent = Array.from(document.scripts).some(
      el => el.dataset.folioAnalyticsSrc === src || el.src === src
    );
    if (alreadyPresent) continue;

    const script = document.createElement("script");
    script.defer = true;
    script.src = src;
    script.dataset.folioAnalyticsSrc = src;
    if (websiteId) {
      script.dataset.websiteId = websiteId;
    }
    if (src.endsWith("/script.js") || src.includes("/script.js?")) {
      script.addEventListener("load", () => {
        // Umami script.js automatically records the current URL on ready; sync baseline first
        // to avoid double-counting the initial pageview, then flush any pending virtual PV.
        w.__folioUmamiLastUrl = currentLocationUrl();
        const pending = w.__folioUmamiPendingPageview;
        w.__folioUmamiPendingPageview = null;
        if (pending && pending.url !== w.__folioUmamiLastUrl) {
          sendPageviewNow(pending.url, pending.title);
        }
      });
    }
    document.head.appendChild(script);
  }
}

/**
 * Shared deferred Umami script loader for both `Footer.astro` and standalone shells
 * (`FullscreenShell.astro`, custom tools). Schedules injection once per browser session
 * after `window.load` + idle, honors `umami.disabled === "1"`, and keeps the virtual
 * pageview deduplication baseline synced across `astro:page-load`.
 */
export function scheduleFolioAnalytics(scripts: string[], websiteId = ""): void {
  if (typeof window === "undefined") return;
  const w = window as FolioUmamiWindow;
  if (!w.__folioUmamiPageLoadBound) {
    w.__folioUmamiPageLoadBound = true;
    document.addEventListener("astro:page-load", () => {
      w.__folioUmamiLastUrl = currentLocationUrl();
    });
  }
  if (scripts.length === 0 || isAnalyticsDisabled()) return;

  const pending = scripts.filter(src => {
    const key = `${src}|${websiteId}`;
    if (scheduledScriptKeys.has(key)) return false;
    const alreadyPresent = Array.from(document.scripts).some(
      el => el.dataset.folioAnalyticsSrc === src || el.src === src
    );
    if (alreadyPresent) {
      scheduledScriptKeys.add(key);
      return false;
    }
    scheduledScriptKeys.add(key);
    return true;
  });

  if (pending.length === 0) {
    w.__folioUmamiLastUrl ??= currentLocationUrl();
    return;
  }

  const runInject = () => {
    injectTrackingScripts(pending, websiteId);
  };

  const enqueueIdle = () => {
    if (typeof w.requestIdleCallback === "function") {
      w.requestIdleCallback(runInject, { timeout: IDLE_TIMEOUT_MS });
    } else {
      window.setTimeout(runInject, FALLBACK_DELAY_MS);
    }
  };

  if (document.readyState === "complete") {
    enqueueIdle();
  } else {
    window.addEventListener("load", enqueueIdle, { once: true });
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function fetchJson<T>(
  url: string,
  signal: AbortSignal,
  headers: HeadersInit = {}
): Promise<T> {
  const response = await fetch(url, { headers, signal });
  if (!response.ok) {
    throw new Error(`Umami request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

export function mountFolioFooterAnalytics(root: HTMLElement): () => void {
  const analyticsOrigin = (root.dataset.analyticsOrigin ?? "").replace(/\/+$/, "");
  const shareSlug = (root.dataset.shareSlug ?? "").trim();
  const configuredWebsiteId = (root.dataset.websiteId ?? "").trim();
  const scripts = parseScripts(root.dataset.analyticsScripts);
  const ttlRaw = Number(root.dataset.cacheTtl);
  const cacheTtlMs = Number.isFinite(ttlRaw) ? Math.max(0, ttlRaw) : 0;

  const pageviewsEl = root.querySelector<HTMLElement>(PAGEVIEWS_SELECTOR);
  const onlineEl = root.querySelector<HTMLElement>(ONLINE_SELECTOR);

  // 1. Schedule deferred tracking scripts once (honors umami.disabled="1").
  if (scripts.length > 0 && (configuredWebsiteId || !shareSlug)) {
    scheduleFolioAnalytics(scripts, configuredWebsiteId);
  }

  // 2. Fetch public read-only stats once immediately on page entry (no polling).
  if (!pageviewsEl && !onlineEl) {
    root.dataset.analyticsState = isAnalyticsDisabled() ? "disabled" : "scripts-only";
    return () => {};
  }

  const applyCounters = (viewsText: string, onlineText: string): void => {
    if (pageviewsEl) pageviewsEl.textContent = viewsText || PLACEHOLDER;
    if (onlineEl) onlineEl.textContent = onlineText || PLACEHOLDER;
  };

  if (!analyticsOrigin || !shareSlug) {
    applyCounters(PLACEHOLDER, PLACEHOLDER);
    root.dataset.analyticsState = "unconfigured";
    return () => {};
  }

  const cacheKey = `${analyticsOrigin}|${shareSlug}|${configuredWebsiteId}`;
  const cached = readCache(cacheKey, cacheTtlMs);
  if (cached) {
    applyCounters(cached.pageviews, cached.online);
    root.dataset.analyticsState = "cached";
    return () => {};
  }

  const controller = new AbortController();

  const run = async () => {
    if (controller.signal.aborted || !root.isConnected) return;

    root.dataset.analyticsState = "loading";

    try {
      const share = await fetchJson<UmamiShareResponse>(
        `${analyticsOrigin}/api/share/${encodeURIComponent(shareSlug)}`,
        controller.signal
      );

      const token = typeof share.token === "string" ? share.token : "";
      const shareId = typeof share.shareId === "string" ? share.shareId : "";
      const shareType = typeof share.shareType === "number" ? share.shareType : 1;
      const resolvedWebsiteId =
        configuredWebsiteId || (typeof share.websiteId === "string" ? share.websiteId : "");

      if (scripts.length > 0 && !configuredWebsiteId && resolvedWebsiteId) {
        scheduleFolioAnalytics(scripts, resolvedWebsiteId);
      }

      if (!token || !shareId || !resolvedWebsiteId) {
        throw new Error("Invalid Umami share response");
      }

      const headers: HeadersInit = {
        "x-umami-share-token": token,
        "x-umami-share-context": JSON.stringify({ shareId, shareType }),
      };

      const now = Date.now();
      const hourAgo = now - HOUR_MS;

      const totalPromise = pageviewsEl
        ? fetchJson<UmamiStatsResponse>(
            `${analyticsOrigin}/api/websites/${encodeURIComponent(resolvedWebsiteId)}/stats?startAt=0&endAt=${now}`,
            controller.signal,
            headers
          )
        : Promise.resolve(null);

      const hourlyPromise = onlineEl
        ? fetchJson<UmamiStatsResponse>(
            `${analyticsOrigin}/api/websites/${encodeURIComponent(resolvedWebsiteId)}/stats?startAt=${hourAgo}&endAt=${now}`,
            controller.signal,
            headers
          )
        : Promise.resolve(null);

      const [totalResult, hourlyResult] = await Promise.allSettled([totalPromise, hourlyPromise]);

      if (controller.signal.aborted || !root.isConnected) return;

      const total = totalResult.status === "fulfilled" ? totalResult.value : null;
      const hourly = hourlyResult.status === "fulfilled" ? hourlyResult.value : null;

      const viewsText = formatCompactCount(total?.pageviews) || PLACEHOLDER;
      const onlineText = formatCompactCount(hourly?.visitors) || PLACEHOLDER;

      applyCounters(viewsText, onlineText);

      const hasAnyRealValue =
        (pageviewsEl && viewsText !== PLACEHOLDER) || (onlineEl && onlineText !== PLACEHOLDER);
      if (hasAnyRealValue) {
        writeCache(
          cacheKey,
          { pageviews: viewsText, online: onlineText, ts: Date.now() },
          cacheTtlMs
        );
        root.dataset.analyticsState = "loaded";
      } else {
        root.dataset.analyticsState = "unavailable";
      }
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return;
      }
      if (root.isConnected) {
        applyCounters(PLACEHOLDER, PLACEHOLDER);
        root.dataset.analyticsState = "error";
      }
    }
  };

  void run();

  return () => {
    controller.abort();
  };
}

export function initFolioFooterAnalytics(): void {
  const teardown = () => {
    cleanupCurrent?.();
    cleanupCurrent = undefined;
    activeRoot = null;
  };

  const mount = () => {
    const root = document.querySelector<HTMLElement>(ROOT_SELECTOR);
    if (!root) {
      teardown();
      return;
    }
    if (root === activeRoot && root.isConnected) {
      return;
    }
    teardown();
    activeRoot = root;
    cleanupCurrent = mountFolioFooterAnalytics(root);
  };

  if (!lifecycleBound) {
    lifecycleBound = true;
    document.addEventListener("astro:page-load", mount);
    document.addEventListener("astro:before-swap", teardown);
    window.addEventListener("pagehide", teardown);
  }

  mount();
}
