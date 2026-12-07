"use strict";

(function () {
  if (!globalThis.XGifMedia) return;

  const catalog = XGifMedia.createCatalog();
  const seenScripts = new WeakSet();
  const seenResources = new Set();
  const videoWatchers = new WeakMap();
  const hostsByRequest = new Map();
  let scanTimer = 0;

  const ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 3a1 1 0 0 1 1 1v8.2l2.3-2.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L11 12.2V4a1 1 0 0 1 1-1zm-7 14a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1z"/></svg>';
  const SPINNER = '<span class="xgif-spin" aria-hidden="true"></span>';

  const BUTTON_CSS = `
    button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      padding: 5px 10px 5px 8px;
      border: 0;
      border-radius: 999px;
      background: rgba(15, 20, 25, 0.78);
      color: #fff;
      font: 700 13px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
      letter-spacing: 0;
      direction: ltr;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
      white-space: nowrap;
      user-select: none;
    }
    button:hover { background: #1d9bf0; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    button[data-state="busy"] { cursor: progress; }
    button[data-state="ok"] { background: #00875a; }
    button[data-state="fallback"] { background: #9a6b00; }
    button[data-state="error"] { background: #c0392b; }
    svg { display: block; flex: none; }
    .xgif-spin {
      width: 12px;
      height: 12px;
      border: 2px solid rgba(255, 255, 255, 0.35);
      border-top-color: #fff;
      border-radius: 50%;
      box-sizing: border-box;
      animation: xgif-spin 0.7s linear infinite;
    }
    @keyframes xgif-spin { to { transform: rotate(360deg); } }
  `;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "xgif" || typeof data.text !== "string") return;
    catalog.ingest(data.text);
    scheduleScan();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message) return;
    if (message.type === "XGIF_STATUS") {
      const host = hostsByRequest.get(message.requestId);
      if (host && host.isConnected) setState(host, message.state, message.text);
      if (message.state === "ok" || message.state === "fallback" || message.state === "error") {
        hostsByRequest.delete(message.requestId);
      }
    }
  });

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.tagName === "SCRIPT") ingestScript(node);
        else if (node.querySelectorAll) node.querySelectorAll("script").forEach(ingestScript);
      }
    }
    scheduleScan();
  });

  function boot() {
    const root = document.documentElement;
    if (!root) return;
    observer.observe(root, { childList: true, subtree: true });
    ingestScripts(document);
    scheduleScan();
    setInterval(scheduleScan, 1500);
  }

  if (document.documentElement) boot();
  else document.addEventListener("DOMContentLoaded", boot, { once: true });

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      try {
        scan();
      } catch (error) {
        console.error("X GIF:", error);
      }
    }, 180);
  }

  function scan() {
    ingestPerformance();
    const videos = document.querySelectorAll("video");
    for (const video of videos) ensureButton(video);
  }

  function ingestScripts(root) {
    if (!root.querySelectorAll) return;
    root.querySelectorAll("script").forEach(ingestScript);
  }

  function ingestScript(script) {
    if (!script || seenScripts.has(script)) return;
    seenScripts.add(script);
    const text = script.textContent;
    if (text && (text.indexOf("twimg.com") !== -1 || text.indexOf("animated_gif") !== -1)) {
      catalog.ingest(text);
    }
  }

  function ingestPerformance() {
    const entries = performance.getEntriesByType("resource");
    for (const entry of entries) {
      const name = entry.name || "";
      if (seenResources.has(name)) continue;
      if (name.indexOf("video.twimg.com") === -1 || name.indexOf(".mp4") === -1) continue;
      seenResources.add(name);
      catalog.ingest(name);
    }
  }

  function watchVideo(video) {
    if (videoWatchers.has(video)) return;
    const attributeObserver = new MutationObserver(scheduleScan);
    attributeObserver.observe(video, { attributes: true, attributeFilter: ["src", "poster"] });
    video.addEventListener("loadedmetadata", scheduleScan);
    videoWatchers.set(video, attributeObserver);
  }

  function playerOf(video) {
    return video.parentElement;
  }

  function hasGifBadge(video) {
    const root = playerOf(video);
    if (!root) return false;
    const nodes = root.querySelectorAll("span, div");
    for (const node of nodes) {
      if (node.childNodes.length === 1 && node.childNodes[0].nodeType === Node.TEXT_NODE && node.textContent.trim() === "GIF") {
        return true;
      }
    }
    return false;
  }

  function sourceUrl(video) {
    if (video.currentSrc) return video.currentSrc;
    if (video.src) return video.src;
    const source = video.querySelector("source[src]");
    return source ? source.src : "";
  }

  function ensureButton(video) {
    watchVideo(video);
    const player = playerOf(video);
    if (!player) return;
    const rect = video.getBoundingClientRect();
    const resolved = rect.width >= 48 && rect.height >= 48
      ? XGifMedia.resolveFromSignals({
          src: sourceUrl(video),
          poster: video.poster || "",
          duration: video.duration,
          hasGifBadge: hasGifBadge(video),
          catalog: catalog,
        })
      : null;
    let host = player.querySelector(":scope > .xgif-dl-host");
    if (!resolved) {
      if (host) host.remove();
      return;
    }
    if (!host) {
      host = createHost();
      player.appendChild(host);
    }
    host.__video = video;
    if (getComputedStyle(player).position === "static") player.style.position = "relative";
  }

  function createHost() {
    const host = document.createElement("div");
    host.className = "xgif-dl-host";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = BUTTON_CSS;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.state = "idle";
    button.title = "Save this GIF as a real .gif file / 把这个 GIF 保存为真正的 .gif 文件";
    button.innerHTML = ICON + '<span data-label>Download GIF</span>';
    button.setAttribute("aria-label", "Download GIF");
    shadow.append(style, button);

    const stop = (event) => {
      event.stopPropagation();
    };
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick"]) {
      button.addEventListener(type, stop);
      host.addEventListener(type, stop);
    }
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      startDownload(host);
    });
    host.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    });
    return host;
  }

  async function startDownload(host) {
    if (host.dataset.busy === "1") return;
    const video = host.__video;
    if (!video || !video.isConnected) return;
    const resolved = XGifMedia.resolveFromSignals({
      src: sourceUrl(video),
      poster: video.poster || "",
      duration: video.duration,
      hasGifBadge: hasGifBadge(video),
      catalog: catalog,
    });
    if (!resolved) {
      setState(host, "error", "No video URL");
      return;
    }
    const requestId = crypto.randomUUID();
    host.dataset.requestId = requestId;
    hostsByRequest.set(requestId, host);
    setState(host, "busy", "Downloading");
    try {
      await chrome.runtime.sendMessage({
        type: "XGIF_CONVERT",
        requestId: requestId,
        candidates: resolved.candidates,
        filenameBase: resolved.id,
      });
    } catch (_error) {
      hostsByRequest.delete(requestId);
      setState(host, "error", "Extension unavailable");
    }
  }

  function setState(host, state, text) {
    const button = host.shadowRoot && host.shadowRoot.querySelector("button");
    const label = host.shadowRoot && host.shadowRoot.querySelector("[data-label]");
    if (!button || !label) return;
    const busy = state === "busy";
    host.dataset.busy = busy ? "1" : "0";
    button.dataset.state = state || "idle";
    label.textContent = text || "Download GIF";
    button.setAttribute("aria-label", text || "Download GIF");
    const icon = button.querySelector("svg, .xgif-spin");
    const wantSpinner = busy;
    const hasSpinner = Boolean(button.querySelector(".xgif-spin"));
    if (wantSpinner && !hasSpinner) {
      if (icon) icon.remove();
      button.insertAdjacentHTML("afterbegin", SPINNER);
    } else if (!wantSpinner && hasSpinner) {
      button.querySelector(".xgif-spin").remove();
      if (!button.querySelector("svg")) button.insertAdjacentHTML("afterbegin", ICON);
    }
    if (state === "ok" || state === "fallback" || state === "error") {
      const snapshot = text;
      setTimeout(() => {
        if (!host.isConnected) return;
        if (label.textContent !== snapshot) return;
        host.dataset.busy = "0";
        button.dataset.state = "idle";
        label.textContent = "Download GIF";
        button.setAttribute("aria-label", "Download GIF");
        const spin = button.querySelector(".xgif-spin");
        if (spin) spin.remove();
        if (!button.querySelector("svg")) button.insertAdjacentHTML("afterbegin", ICON);
      }, 2800);
    }
  }
})();
