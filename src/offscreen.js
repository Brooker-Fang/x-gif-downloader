import { convertMp4ToGif } from "./convert.js";

const MAX_BYTES = 20 * 1024 * 1024;

connect();

function connect() {
  const port = chrome.runtime.connect({ name: "xgif-offscreen" });
  port.onDisconnect.addListener(() => {
    setTimeout(connect, 250);
  });
  port.onMessage.addListener((message) => {
    if (!message || message.type !== "convert") return;
    convertOne(port, message);
  });
}

async function convertOne(port, message) {
  const report = (phase, ratio) => {
    port.postMessage({
      type: "progress",
      requestId: message.requestId,
      phase: phase,
      ratio: ratio,
    });
  };

  try {
    report("download", 0);
    const mp4 = await fetchFirstMp4(message.candidates || []);
    report("decode", 0);
    try {
      const gif = await convertMp4ToGif(mp4, {
        onProgress(progress) {
          report(progress.phase, progress.ratio);
        },
      });
      port.postMessage({
        type: "done",
        requestId: message.requestId,
        mime: "image/gif",
        fallback: false,
        blobUrl: objectUrl(gif, "image/gif"),
        base64: toBase64(gif),
      });
    } catch (error) {
      port.postMessage({
        type: "done",
        requestId: message.requestId,
        mime: "video/mp4",
        fallback: true,
        reason: error && error.message ? error.message : "转换失败",
        blobUrl: objectUrl(mp4, "video/mp4"),
        base64: toBase64(mp4),
      });
    }
  } catch (error) {
    port.postMessage({
      type: "error",
      requestId: message.requestId,
      message: error && error.message ? error.message : "转换失败",
    });
  }
}

async function fetchFirstMp4(candidates) {
  let lastError = new Error("视频下载失败");
  for (const url of candidates) {
    if (!isAllowedMediaUrl(url)) continue;
    try {
      const response = await fetch(url, { credentials: "omit", cache: "force-cache" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared > MAX_BYTES) throw new Error("文件过大");
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength < 16 || buffer.byteLength > MAX_BYTES) throw new Error("文件大小异常");
      if (!looksLikeMp4(buffer)) throw new Error("不是 MP4");
      return new Uint8Array(buffer);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function isAllowedMediaUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === "video.twimg.com" && /\.mp4$/i.test(parsed.pathname);
  } catch (_error) {
    return false;
  }
}

function looksLikeMp4(buffer) {
  const bytes = new Uint8Array(buffer, 4, 4);
  return String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "ftyp";
}

function objectUrl(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  setTimeout(() => URL.revokeObjectURL(url), 120000);
  return url;
}

function toBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode.apply(null, view.subarray(i, i + chunk));
  }
  return btoa(binary);
}
