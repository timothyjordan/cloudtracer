(() => {
  const form = document.getElementById("scan-form");
  const input = document.getElementById("domain-input");
  const submitBtn = document.getElementById("scan-submit");
  const statusEl = document.getElementById("scan-status");
  const actionsEl = document.getElementById("scan-actions");
  const headingEl = document.getElementById("scan-heading");
  const copyBtn = document.getElementById("copy-json");
  const resultsEl = document.getElementById("scan-results");

  if (!form || !input || !submitBtn || !statusEl || !actionsEl || !headingEl || !copyBtn || !resultsEl) {
    return;
  }

  let latestResult = null;
  let activeScanId = 0;
  let activeController = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function card(title, primaryText, rows, muted = false) {
    const section = el("section", "scan-card");
    section.appendChild(el("h3", "scan-card-title", title));
    section.appendChild(el("p", muted ? "scan-primary is-muted" : "scan-primary", primaryText));
    for (const line of rows) {
      if (line) section.appendChild(el("p", "scan-kv", line));
    }
    return section;
  }

  function renderResult(r) {
    const frag = document.createDocumentFragment();

    if (r.registration) {
      frag.appendChild(
        card("Registration", r.registration.registrar, [
          r.registration.registeredDate ? "Registered: " + r.registration.registeredDate.slice(0, 10) : "",
          r.registration.expirationDate ? "Expires: " + r.registration.expirationDate.slice(0, 10) : "",
          "Source: " + r.registration.source.toUpperCase(),
        ]),
      );
    } else {
      frag.appendChild(card("Registration", "Not found", [], true));
    }

    if (r.dns) {
      frag.appendChild(
        card(
          "DNS",
          r.dns.provider ? r.dns.provider.name : "Unknown provider",
          r.dns.nameservers.length ? ["NS: " + r.dns.nameservers.slice(0, 4).join(", ")] : [],
          !r.dns.provider,
        ),
      );
    }

    if (r.cdn && r.cdn.providers.length) {
      frag.appendChild(
        card(
          "CDN / WAF",
          r.cdn.providers.map((p) => p.provider.name).join(", "),
          r.cdn.providers.flatMap((p) => p.evidence).slice(0, 3),
        ),
      );
    } else {
      frag.appendChild(card("CDN / WAF", "None detected", [], true));
    }

    if (r.hosting) {
      const h = r.hosting;
      let title = h.provider ? h.provider.name : "Unknown provider";
      let muted = !h.provider;
      const rows = [];
      if (h.platform && h.behindCdn) {
        title = h.platform.name + " (behind " + h.behindCdn + ")";
        muted = false;
      } else if (h.platform && h.provider && h.platform.name !== h.provider.name) {
        title = h.platform.name + " (on " + h.provider.name + ")";
        muted = false;
      } else if (h.platform) {
        title = h.platform.name;
        muted = false;
      } else if (h.behindCdn) {
        title = "Origin: unknown (behind " + h.behindCdn + ")";
        muted = true;
      }
      if (h.asn) rows.push("ASN: " + h.asn.number + " (" + h.asn.name + ")");
      const ips = [...h.ipAddresses.v4, ...h.ipAddresses.v6].slice(0, 4);
      if (ips.length) rows.push("IP: " + ips.join(", "));
      frag.appendChild(card("Hosting", title, rows, muted));
    }

    if (r.ssl) {
      frag.appendChild(
        card("SSL / TLS", r.ssl.issuer, [
          "Expires: " + r.ssl.validTo.slice(0, 10) + " (" + r.ssl.daysUntilExpiry + "d)",
          r.ssl.san.length ? "SANs: " + r.ssl.san.length : "",
        ]),
      );
    } else {
      frag.appendChild(card("SSL / TLS", "Unavailable (CT logs)", [], true));
    }

    if (r.email) {
      const auth = [];
      if (r.email.spf) auth.push("SPF");
      if (r.email.dmarc) auth.push("DMARC");
      frag.appendChild(
        card(
          "Email",
          r.email.provider ? r.email.provider.name : r.email.mxRecords.length ? "Custom" : "No mail",
          [
            r.email.mxRecords.length ? "MX: " + r.email.mxRecords.slice(0, 2).map((m) => m.exchange).join(", ") : "",
            auth.length ? "Auth: " + auth.join(", ") : "",
          ],
          !r.email.provider,
        ),
      );
    }

    if (r.thirdPartyServices && r.thirdPartyServices.length) {
      frag.appendChild(
        card(
          "Third-Party Services",
          r.thirdPartyServices.length + " detected",
          [r.thirdPartyServices.map((s) => s.name).join(", ")],
        ),
      );
    } else {
      frag.appendChild(card("Third-Party Services", "None detected", [], true));
    }

    if (r.performance) {
      frag.appendChild(
        card(
          "Performance",
          r.performance.totalResponseMs >= 0 ? r.performance.totalResponseMs + "ms total" : "Measured",
          [
            r.performance.dnsResolutionMs >= 0 ? "DNS: " + r.performance.dnsResolutionMs + "ms" : "",
            r.performance.ttfbMs >= 0 ? "TTFB: " + r.performance.ttfbMs + "ms" : "",
          ],
        ),
      );
    }

    resultsEl.replaceChildren(frag);
    resultsEl.hidden = false;
    headingEl.textContent = r.domain;
    actionsEl.hidden = false;
  }

  function durationBucket(ms) {
    if (ms < 1000) return "<1s";
    if (ms < 3000) return "1-3s";
    if (ms < 10000) return "3-10s";
    return ">10s";
  }

  function countResolvedScanners(r) {
    let n = 0;
    if (r.registration) n++;
    if (r.dns) n++;
    if (r.cdn) n++;
    if (r.hosting) n++;
    if (r.ssl) n++;
    if (r.performance) n++;
    if (r.email) n++;
    if (Array.isArray(r.thirdPartyServices)) n++;
    return n;
  }

  function classifyHttpStatus(status) {
    if (status === 400) return "invalid_input";
    if (status === 429) return "rate_limited";
    if (status >= 500) return "server";
    return "other";
  }

  function trackWebEvent(name, params) {
    try {
      window.cloudtracerTrack?.(name, params);
    } catch {}
  }

  async function runDomainScan(raw) {
    const domain = raw.trim();
    if (!domain) return;

    const scanId = ++activeScanId;
    const startedAt = Date.now();
    if (activeController) {
      activeController.abort();
    }
    const controller = new AbortController();
    activeController = controller;

    input.value = domain;
    submitBtn.disabled = true;
    statusEl.classList.remove("is-error");
    statusEl.classList.add("is-loading");
    statusEl.textContent = "Scanning " + domain + "...";
    resultsEl.hidden = true;
    actionsEl.hidden = true;

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("domain", domain);
    try {
      window.cloudtracerSyncPageLocation?.();
    } catch {}
    window.history.replaceState({}, "", nextUrl.toString());
    try {
      window.cloudtracerSyncPageLocation?.();
    } catch {}

    let errorClass = "other";
    try {
      const res = await fetch("/api/scan?domain=" + encodeURIComponent(domain), {
        signal: controller.signal,
      });
      if (scanId !== activeScanId) return;
      const contentType = res.headers.get("content-type") || "";
      let data = null;
      if (contentType.includes("application/json")) {
        try {
          data = await res.json();
        } catch {
          data = null;
        }
      }
      if (scanId !== activeScanId) return;
      if (!res.ok) {
        errorClass = classifyHttpStatus(res.status);
        throw new Error((data && data.error) || "Scan failed (HTTP " + res.status + ").");
      }
      if (!data) {
        errorClass = "server";
        throw new Error("Unexpected response from scanner (HTTP " + res.status + ").");
      }
      latestResult = data;
      statusEl.classList.remove("is-loading");
      statusEl.textContent = "Completed scan for " + data.domain + ".";
      renderResult(data);
      trackWebEvent("web_scan_completed", {
        duration: durationBucket(Date.now() - startedAt),
        resolved_count: countResolvedScanners(data),
      });
    } catch (err) {
      if (scanId !== activeScanId || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      if (
        errorClass === "other" &&
        (err instanceof TypeError || (err && err.name === "TypeError"))
      ) {
        errorClass = "network";
      }
      trackWebEvent("web_scan_error", { error_class: errorClass });
      statusEl.classList.remove("is-loading");
      statusEl.classList.add("is-error");
      statusEl.textContent = err instanceof Error ? err.message : "Scan failed.";
    } finally {
      if (scanId === activeScanId) {
        statusEl.classList.remove("is-loading");
        submitBtn.disabled = false;
        activeController = null;
      }
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void runDomainScan(input.value);
  });

  document.querySelectorAll(".scan-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const d = chip.getAttribute("data-domain");
      if (d) void runDomainScan(d);
    });
  });

  copyBtn.addEventListener("click", async () => {
    if (!latestResult) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(latestResult, null, 2));
      trackWebEvent("web_scan_copy_json", {});
      copyBtn.textContent = "Copied";
      copyBtn.classList.add("is-copied");
      setTimeout(() => {
        copyBtn.textContent = "Copy JSON";
        copyBtn.classList.remove("is-copied");
      }, 1400);
    } catch {
      copyBtn.textContent = "Copy failed";
    }
  });

  const initial = new URLSearchParams(window.location.search).get("domain");
  if (initial) void runDomainScan(initial);
})();
