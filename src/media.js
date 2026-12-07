"use strict";

/*
 * Find the real video.twimg.com MP4 behind an X GIF.
 * Loaded as a classic content script and as a Node test module.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.XGifMedia = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAX_SECONDS = 15;
  const ROUGH_URL = /https?:\\?\/\\?\/video\.twimg\.com[^\s"'<>]{0,500}/gi;

  function createCatalog() {
    const map = new Map();
    return {
      ingest(text) {
        ingestText(map, text);
      },
      get(key) {
        return map.get(key) || null;
      },
      size() {
        return map.size;
      },
    };
  }

  function cleanupUrl(raw) {
    if (!raw) return null;
    let text = String(raw).trim();
    if (!text || text.startsWith("blob:") || text.startsWith("data:")) return null;
    text = text.replace(/\\u0026/gi, "&").replace(/\\u002f/gi, "/");
    text = text.replace(/\\\//g, "/");
    text = text.replace(/&amp;/gi, "&");
    text = text.replace(/\\+$/g, "");
    const match = text.match(/https?:\/\/video\.twimg\.com\/[^\s"'<>\\]+/i);
    if (!match) return null;
    let candidate = match[0].replace(/\\+$/g, "").replace(/[),]+$/g, "");
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "https:" || parsed.hostname !== "video.twimg.com") return null;
      if (!/\.mp4$/i.test(parsed.pathname)) return null;
      return parsed.toString();
    } catch (_error) {
      return null;
    }
  }

  function mediaKeyFromUrl(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_error) {
      return null;
    }
    const path = parsed.pathname;
    let match = path.match(/\/tweet_video\/([A-Za-z0-9_-]{6,40})\.mp4$/);
    if (match) return { key: "tv:" + match[1], id: match[1], family: "tweet_video" };
    match = path.match(/\/amplify_video\/(\d{5,30})\//);
    if (match) return { key: "av:" + match[1], id: match[1], family: "amplify" };
    match = path.match(/\/ext_tw_video\/(\d{5,30})\//);
    if (match) return { key: "ev:" + match[1], id: match[1], family: "ext" };
    const file = (path.split("/").pop() || "clip").replace(/\.mp4$/i, "");
    const id = file.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "clip";
    return { key: "other:" + id, id: id, family: "other" };
  }

  function thumbKey(raw) {
    if (!raw) return null;
    const text = String(raw);
    let match = text.match(/tweet_video(?:_thumb)?\/([A-Za-z0-9_-]{6,40})/);
    if (match) {
      const id = match[1].replace(/\.(?:jpg|jpeg|png|webp|mp4)$/i, "");
      return { key: "tv:" + id, id: id, family: "tweet_video" };
    }
    match = text.match(/amplify_video(?:_thumb)?\/(\d{5,30})/);
    if (match) return { key: "av:" + match[1], id: match[1], family: "amplify" };
    match = text.match(/ext_tw_video(?:_thumb)?\/(\d{5,30})/);
    if (match) return { key: "ev:" + match[1], id: match[1], family: "ext" };
    return null;
  }

  function canonicalTweetVideoUrl(id) {
    if (!/^[A-Za-z0-9_-]{6,40}$/.test(id || "")) return null;
    return "https://video.twimg.com/tweet_video/" + id + ".mp4";
  }

  function variantScore(url) {
    const match = String(url).match(/\/(\d{2,4})x(\d{2,4})\//);
    // tweet_video files have a single rendition and no WxH in the path.
    if (!match) return 1;
    const width = Number(match[1]);
    const height = Number(match[2]);
    const edge = Math.max(width, height);
    const area = width * height;
    // Keep a source large enough to scale down cleanly, and skip 1080p-and-up.
    if (edge > 1280) return -edge;
    return area;
  }

  function durationNear(text, index) {
    const start = Math.max(0, index - 1600);
    const windowText = text.slice(start, index + 120);
    const match = windowText.match(/duration_millis\\?"?\s*:\s*(\d+)/);
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
  }

  function remember(map, entry) {
    const prev = map.get(entry.key);
    if (!prev) {
      map.set(entry.key, entry);
      while (map.size > 500) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
      return;
    }
    const betterUrl = entry.score > prev.score;
    map.set(entry.key, {
      key: entry.key,
      id: entry.id || prev.id,
      family: entry.family || prev.family,
      url: betterUrl ? entry.url : prev.url,
      score: betterUrl ? entry.score : prev.score,
      durationMs: prev.durationMs || entry.durationMs || null,
      kind: prev.kind === "animated_gif" || entry.kind === "animated_gif" ? "animated_gif" : "video",
    });
  }

  function ingestText(map, text) {
    if (!text || typeof text !== "string") return;
    if (text.indexOf("video.twimg.com") === -1 && text.indexOf("tweet_video") === -1) return;
    ROUGH_URL.lastIndex = 0;
    let match;
    while ((match = ROUGH_URL.exec(text))) {
      const url = cleanupUrl(match[0]);
      if (!url) continue;
      const key = mediaKeyFromUrl(url);
      if (!key) continue;
      remember(map, {
        key: key.key,
        id: key.id,
        family: key.family,
        url: url,
        score: variantScore(url),
        durationMs: durationNear(text, match.index),
        kind: key.family === "tweet_video" ? "animated_gif" : "video",
      });
    }
  }

  function knownDurationSec(durationSec, durationMs) {
    if (Number.isFinite(durationSec) && durationSec > 0) return durationSec;
    if (Number.isFinite(durationMs) && durationMs > 0) return durationMs / 1000;
    return null;
  }

  function pushUrl(list, raw) {
    const url = cleanupUrl(raw);
    if (url && list.indexOf(url) === -1) list.push(url);
  }

  function sanitizeId(id) {
    const clean = String(id || "clip").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48);
    return clean || "clip";
  }

  function resolveFromSignals(signals) {
    const src = signals && signals.src || "";
    const poster = signals && signals.poster || "";
    const hasGifBadge = Boolean(signals && signals.hasGifBadge);
    const catalog = signals && signals.catalog;
    const direct = cleanupUrl(src);
    const fromThumb = thumbKey(poster) || thumbKey(src);
    const fromDirect = direct ? mediaKeyFromUrl(direct) : null;
    const identity = fromThumb || fromDirect;
    const record = identity && catalog && typeof catalog.get === "function" ? catalog.get(identity.key) : null;
    const family = (identity && identity.family) || (record && record.family) || null;
    const id = (identity && identity.id) || (record && record.id) || null;
    const durationSec = knownDurationSec(signals && signals.duration, record && record.durationMs);
    const isGif = family === "tweet_video" || hasGifBadge || (record && record.kind === "animated_gif");
    const isShort = durationSec != null && durationSec >= 0.15 && durationSec <= MAX_SECONDS;
    if (!isGif && !isShort) return null;

    const candidates = [];
    if (direct) pushUrl(candidates, direct);
    if (record && record.url) pushUrl(candidates, record.url);
    if (family === "tweet_video" && id) pushUrl(candidates, canonicalTweetVideoUrl(id));
    if (!candidates.length) return null;

    return {
      url: candidates[0],
      candidates: candidates,
      id: sanitizeId(id),
      kind: isGif ? "animated_gif" : "video",
      durationSec: durationSec,
    };
  }

  return {
    MAX_SECONDS: MAX_SECONDS,
    createCatalog: createCatalog,
    cleanupUrl: cleanupUrl,
    mediaKeyFromUrl: mediaKeyFromUrl,
    thumbKey: thumbKey,
    canonicalTweetVideoUrl: canonicalTweetVideoUrl,
    variantScore: variantScore,
    resolveFromSignals: resolveFromSignals,
  };
});
