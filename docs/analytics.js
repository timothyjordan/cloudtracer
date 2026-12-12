/**
 * Privacy-hardened GA4 analytics for cloudtracer.dev.
 *
 * Skips loading gtag.js entirely when:
 *   1. GA4_MEASUREMENT_ID is empty.
 *   2. Hostname is not cloudtracer.dev / www.cloudtracer.dev (keeps local dev,
 *      forks, and previews from polluting production metrics).
 *   3. The browser sends Do Not Track ("1" or "yes").
 *   4. The visitor opted out via the /privacy.html toggle
 *      (localStorage["cloudtracer:ga-opt-out"] === "1").
 *
 * Query strings are stripped from page_location and same-origin referrers via
 * a persistent `gtag("set", ...)` call (refreshed around `history.replaceState`
 * in scanner.js) and on every custom event, so `?domain=<host>` from the public
 * web scanner is never sent to Google Analytics.
 */
(() => {
  const GA4_MEASUREMENT_ID = "G-YQMKQ9JJF1";
  const OPT_OUT_KEY = "cloudtracer:ga-opt-out";
  const GA_DISABLE_KEY = "ga-disable-" + GA4_MEASUREMENT_ID;
  const PRODUCTION_HOSTS = new Set(["cloudtracer.dev", "www.cloudtracer.dev"]);

  function categorizeSection(pathname) {
    const clean = String(pathname || "/").replace(/\/+$/, "") || "/";
    if (clean === "/" || clean === "/index.html") return "home";
    if (clean === "/scan" || clean === "/scan.html") return "scan";
    if (clean === "/compare" || clean === "/compare.html") return "compare";
    if (clean === "/privacy" || clean === "/privacy.html") return "privacy";
    return "other";
  }

  function classifyOutboundDestination(hostname) {
    const host = String(hostname || "").toLowerCase();
    if (host === "github.com" || host.endsWith(".github.com")) return "github";
    if (host === "npmjs.com" || host.endsWith(".npmjs.com")) return "npm";
    if (
      host === "chromewebstore.google.com" ||
      host === "chrome.google.com"
    ) {
      return "chrome_web_store";
    }
    return "other";
  }

  function sanitizePageLocation(loc) {
    if (!loc) return "";
    return String(loc.origin || "") + String(loc.pathname || "/");
  }

  function sanitizePageReferrer(referrer, currentOrigin) {
    if (!referrer) return "";
    try {
      const parsed = new URL(referrer);
      if (
        parsed.origin === currentOrigin ||
        PRODUCTION_HOSTS.has(parsed.hostname)
      ) {
        return parsed.origin + parsed.pathname;
      }
      return referrer;
    } catch {
      return "";
    }
  }

  function getStorage() {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  }

  function isOptedOut(storage) {
    try {
      return storage ? storage.getItem(OPT_OUT_KEY) === "1" : false;
    } catch {
      return false;
    }
  }

  function hasDoNotTrack(nav, win) {
    try {
      const dnt = (nav && nav.doNotTrack) || (win && win.doNotTrack);
      return dnt === "1" || dnt === "yes";
    } catch {
      return false;
    }
  }

  function shouldLoadAnalytics(opts) {
    if (!opts.measurementId) return false;
    if (!PRODUCTION_HOSTS.has(opts.hostname)) return false;
    if (hasDoNotTrack(opts.navigatorObj, opts.windowObj)) return false;
    if (isOptedOut(opts.storage)) return false;
    return true;
  }

  function isDisabledRuntime() {
    return typeof window !== "undefined" && window[GA_DISABLE_KEY] === true;
  }

  function syncPageLocation() {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    if (isDisabledRuntime() || typeof window.gtag !== "function") return;
    const loc = window.location;
    window.gtag("set", {
      page_location: sanitizePageLocation(loc),
      page_referrer: sanitizePageReferrer(document.referrer, loc && loc.origin),
    });
  }

  function initPrivacyToggle() {
    if (typeof document === "undefined") return;
    const btn = document.getElementById("ga-opt-out-toggle");
    const status = document.getElementById("ga-opt-out-status");
    if (!btn || !status) return;

    const storage = getStorage();

    function render() {
      const disabled = isOptedOut(storage);
      btn.textContent = disabled
        ? "Enable analytics on this site"
        : "Disable analytics on this site";
      btn.setAttribute("aria-pressed", disabled ? "true" : "false");
      status.textContent = disabled
        ? "Analytics is disabled on this site immediately. Future page loads will not load Google Analytics."
        : "Analytics is enabled on this site unless your browser sends Do Not Track.";
    }

    btn.addEventListener("click", () => {
      try {
        if (!storage) throw new Error("localStorage unavailable");
        if (isOptedOut(storage)) {
          storage.removeItem(OPT_OUT_KEY);
          if (typeof window !== "undefined") window[GA_DISABLE_KEY] = false;
        } else {
          storage.setItem(OPT_OUT_KEY, "1");
          // Google's documented kill switch stops all further hits from an
          // already-loaded gtag.js immediately without requiring a reload.
          if (typeof window !== "undefined") window[GA_DISABLE_KEY] = true;
        }
      } catch {
        status.textContent =
          "Could not save your preference because localStorage is unavailable in this browser.";
        return;
      }
      render();
    });

    render();
  }

  function initAnalytics() {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    window.cloudtracerSyncPageLocation = syncPageLocation;
    window.cloudtracerTrack = function (name, params) {
      if (isDisabledRuntime() || typeof window.gtag !== "function") return;
      const loc = window.location;
      const cleanLocation = sanitizePageLocation(loc);
      const cleanReferrer = sanitizePageReferrer(document.referrer, loc && loc.origin);
      window.gtag("set", {
        page_location: cleanLocation,
        page_referrer: cleanReferrer,
      });
      const payload = {
        surface: "web",
        ...(params || {}),
        page_location: cleanLocation,
        page_referrer: cleanReferrer,
      };
      window.gtag("event", name, payload);
    };

    const storage = getStorage();
    const loc = window.location;
    if (
      !shouldLoadAnalytics({
        measurementId: GA4_MEASUREMENT_ID,
        hostname: loc && loc.hostname,
        navigatorObj: typeof navigator !== "undefined" ? navigator : null,
        windowObj: window,
        storage,
      })
    ) {
      window[GA_DISABLE_KEY] = true;
      return;
    }

    window[GA_DISABLE_KEY] = false;

    const script = document.createElement("script");
    script.async = true;
    script.src =
      "https://www.googletagmanager.com/gtag/js?id=" +
      encodeURIComponent(GA4_MEASUREMENT_ID);
    document.head.appendChild(script);

    window.dataLayer = window.dataLayer || [];
    function gtag() {
      window.dataLayer.push(arguments);
    }
    window.gtag = gtag;

    const cleanLocation = sanitizePageLocation(loc);
    const cleanReferrer = sanitizePageReferrer(document.referrer, loc && loc.origin);

    gtag("js", new Date());
    // Persistent override ensures automatic Enhanced Measurement events
    // (scroll, engagement, history changes) never read ?domain= from location.
    gtag("set", {
      page_location: cleanLocation,
      page_referrer: cleanReferrer,
    });
    gtag("config", GA4_MEASUREMENT_ID, {
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_flags: "SameSite=None;Secure",
      page_location: cleanLocation,
      page_referrer: cleanReferrer,
    });

    gtag("event", "docs_section_view", {
      surface: "web",
      section: categorizeSection(loc && loc.pathname),
      page_location: cleanLocation,
      page_referrer: cleanReferrer,
    });

    document.addEventListener("click", (event) => {
      if (isDisabledRuntime()) return;
      const target = event && event.target;
      const link = target && target.closest ? target.closest("a[href]") : null;
      if (!link) return;
      const href = link.getAttribute("href");
      if (!href) return;
      let parsed;
      try {
        parsed = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (parsed.hostname === window.location.hostname) return;
      window.cloudtracerTrack("outbound_click", {
        destination: classifyOutboundDestination(parsed.hostname),
      });
    });
  }

  globalThis.__cloudtracerAnalytics = {
    GA4_MEASUREMENT_ID,
    OPT_OUT_KEY,
    GA_DISABLE_KEY,
    categorizeSection,
    classifyOutboundDestination,
    sanitizePageLocation,
    sanitizePageReferrer,
    shouldLoadAnalytics,
    syncPageLocation,
    initAnalytics,
    initPrivacyToggle,
  };

  initAnalytics();
  initPrivacyToggle();
})();
