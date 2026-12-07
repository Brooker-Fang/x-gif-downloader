"use strict";

const OFFSCREEN_URL = "src/offscreen.html";

let offscreenPort = null;
let creatingOffscreen = null;
const portWaiters = [];
const pending = new Map();
const queue = [];
let pumping = false;
let registerTask = null;

chrome.runtime.onInstalled.addListener(() => {
  registerMainWorld().catch((error) => console.error("X GIF:", error));
});

registerMainWorld().catch((error) => console.error("X GIF:", error));

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "xgif-offscreen") return;
  offscreenPort = port;
  port.onMessage.addListener(onOffscreenMessage);
  port.onDisconnect.addListener(() => {
    if (offscreenPort === port) offscreenPort = null;
    for (const [requestId, job] of pending) {
      pending.delete(requestId);
      job.reject(new Error("转换页面已关闭"));
    }
  });
  const waiters = portWaiters.splice(0, portWaiters.length);
  for (const waiter of waiters) waiter();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "XGIF_CONVERT") return false;
  const tabId = sender.tab && sender.tab.id;
  queue.push({ message: message, tabId: tabId });
  sendResponse({ ok: true });
  pump();
  return false;
});

function registerMainWorld() {
  if (!registerTask) {
    registerTask = actuallyRegister().finally(() => {
      registerTask = null;
    });
  }
  return registerTask;
}

async function actuallyRegister() {
  await chrome.scripting.unregisterContentScripts({ ids: ["xgif-main"] }).catch(() => {});
  await chrome.scripting.registerContentScripts([
    {
      id: "xgif-main",
      js: ["src/inject.js"],
      matches: [
        "https://x.com/*",
        "https://twitter.com/*",
        "https://*.x.com/*",
        "https://*.twitter.com/*",
      ],
      runAt: "document_start",
      world: "MAIN",
      persistAcrossSessions: true,
    },
  ]);
}

function pump() {
  if (pumping) return;
  pumping = true;
  const step = () => {
    const job = queue.shift();
    if (!job) {
      pumping = false;
      return;
    }
    runJob(job.message, job.tabId)
      .catch((error) => console.error("X GIF:", error))
      .finally(step);
  };
  step();
}

async function runJob(message, tabId) {
  const requestId = String(message.requestId || "");
  const filenameBase = sanitizeId(message.filenameBase);
  const candidates = uniqueAllowed(message.candidates);
  if (!requestId || !candidates.length) {
    notify(tabId, requestId, "error", "No video URL");
    return;
  }

  notify(tabId, requestId, "busy", "Downloading");
  try {
    const result = await convertInOffscreen(requestId, candidates, (progress) => {
      const pct = Math.max(0, Math.min(100, Math.round((progress.ratio || 0) * 100)));
      const label = progress.phase === "encode" ? "Making GIF" : progress.phase === "download" ? "Downloading" : "Decoding";
      notify(tabId, requestId, "busy", label + " " + pct + "%");
    });
    const extension = result.fallback ? "mp4" : "gif";
    await downloadBase64(result.base64, "X-GIF/" + filenameBase + "." + extension, result.mime, result.blobUrl);
    notify(tabId, requestId, result.fallback ? "fallback" : "ok", result.fallback ? "Saved MP4" : "Saved GIF");
  } catch (error) {
    console.log("X GIF failed: " + (error && error.message ? error.message : error));
    notify(tabId, requestId, "error", friendlyError(error));
  }
}

function convertInOffscreen(requestId, candidates, onProgress) {
  return new Promise((resolve, reject) => {
    ensureOffscreen()
      .then(() => {
        const timer = setTimeout(() => {
          pending.delete(requestId);
          reject(new Error("转换超时"));
        }, 90000);
        pending.set(requestId, {
          onProgress: onProgress,
          resolve(value) {
            clearTimeout(timer);
            resolve(value);
          },
          reject(error) {
            clearTimeout(timer);
            reject(error);
          },
        });
        try {
          offscreenPort.postMessage({
            type: "convert",
            requestId: requestId,
            candidates: candidates,
          });
        } catch (error) {
          pending.delete(requestId);
          clearTimeout(timer);
          reject(error);
        }
      })
      .catch(reject);
  });
}

function onOffscreenMessage(message) {
  if (!message || !message.requestId) return;
  const job = pending.get(message.requestId);
  if (!job) return;
  if (message.type === "progress") {
    job.onProgress(message);
    return;
  }
  pending.delete(message.requestId);
  if (message.type === "done") job.resolve(message);
  else job.reject(new Error(message.message || "转换失败"));
}

async function ensureOffscreen() {
  const hasDocument = await chrome.offscreen.hasDocument();
  if (!hasDocument) {
    if (!creatingOffscreen) {
      creatingOffscreen = chrome.offscreen
        .createDocument({
          url: OFFSCREEN_URL,
          reasons: ["BLOBS"],
          justification: "在本地把短视频逐帧编码为 GIF，不上传媒体文件。",
        })
        .finally(() => {
          creatingOffscreen = null;
        });
    }
    await creatingOffscreen;
  }
  if (offscreenPort) return;
  await new Promise((resolve, reject) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("转换页面没有就绪"));
    }, 8000);
    portWaiters.push(() => {
      clearTimeout(timer);
      done();
    });
    if (offscreenPort) {
      clearTimeout(timer);
      done();
    }
  });
}

async function downloadBase64(base64, filename, mime, blobUrl) {
  if (mime === "image/gif" && base64) {
    const head = atob(base64.slice(0, 8));
    if (head.slice(0, 6) !== "GIF89a" && head.slice(0, 6) !== "GIF87a") throw new Error("GIF 数据无效");
  }
  const attempts = [];
  if (base64) attempts.push({ url: "data:" + mime + ";base64," + base64, filename: filename });
  if (blobUrl) attempts.push({ url: blobUrl, filename: filename });
  let lastError = new Error("没有可保存的数据");
  for (const attempt of attempts) {
    try {
      const id = await chrome.downloads.download({
        url: attempt.url,
        filename: attempt.filename,
        saveAs: false,
        conflictAction: "uniquify",
      });
      await waitUntilDownloaded(id);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function waitUntilDownloaded(downloadId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.downloads.onChanged.removeListener(onChanged);
      resolve();
    }, 15000);
    function onChanged(delta) {
      if (!delta || delta.id !== downloadId) return;
      if (delta.error && delta.error.current) {
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(onChanged);
        reject(new Error(delta.error.current));
        return;
      }
      if (delta.state && delta.state.current === "complete") {
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(onChanged);
        resolve();
      }
    }
    chrome.downloads.onChanged.addListener(onChanged);
  });
}

function friendlyError(error) {
  const text = error && error.message ? error.message : "Save failed";
  const known = {
    "未找到地址": "No video URL",
    "视频下载失败": "Download failed",
    "文件过大": "File too large",
    "文件大小异常": "File size is invalid",
    "不是 MP4": "Not an MP4",
    "转换失败": "Conversion failed",
    "转换超时": "Timed out",
    "转换页面没有就绪": "Converter not ready",
    "转换页面已关闭": "Converter closed",
    "没有可保存的数据": "Nothing to save",
    "GIF 数据无效": "Invalid GIF",
    "保存超时": "Save timed out",
    "保存失败": "Save failed",
  };
  if (known[text]) return known[text];
  if (/^HTTP \d+$/.test(text)) return "Download failed";
  if (/^[A-Z0-9_]+$/.test(text)) return "Save failed";
  if (/[\u3400-\u9fff]/.test(text) || text.length > 40) return "Save failed";
  return text;
}

function notify(tabId, requestId, state, text) {
  if (tabId == null || !requestId) return;
  chrome.tabs.sendMessage(tabId, {
    type: "XGIF_STATUS",
    requestId: requestId,
    state: state,
    text: text,
  }).catch(() => {});
}

function isAllowedMediaUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === "video.twimg.com" && /\.mp4$/i.test(parsed.pathname);
  } catch (_error) {
    return false;
  }
}

function uniqueAllowed(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (typeof item !== "string" || !isAllowedMediaUrl(item)) continue;
    if (out.indexOf(item) === -1) out.push(item);
  }
  return out.slice(0, 6);
}

function sanitizeId(id) {
  const clean = String(id || "clip").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48);
  return clean || "clip";
}
