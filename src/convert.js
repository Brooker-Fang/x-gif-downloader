import { GIFEncoder, quantize } from "../lib/gifenc.esm.js";
import { createFile, DataStream } from "../lib/mp4box/mp4box.all.mjs";

const MAX_EDGE = 480;
const MAX_DURATION_SEC = 15;
const MAX_FRAMES = 180;

export async function convertMp4ToGif(input, options = {}) {
  const maxEdge = options.maxEdge || MAX_EDGE;
  const onProgress = options.onProgress || function () {};
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  if (!bytes || bytes.byteLength < 16) {
    throw new Error("视频数据为空");
  }

  onProgress({ phase: "decode", ratio: 0 });
  const decoded = await decodeVideoFrames(bytes, { maxEdge: maxEdge, onProgress: onProgress });
  if (!decoded.frames.length) {
    throw new Error("没有解码出任何画面");
  }
  if (averageLuma(decoded.frames) < 2) {
    throw new Error("解码结果是空白画面");
  }

  onProgress({ phase: "encode", ratio: 0 });
  await yieldToBrowser();
  const gif = await encodeGif(decoded, onProgress);
  onProgress({ phase: "encode", ratio: 1 });
  return gif;
}

async function decodeVideoFrames(bytes, { maxEdge, onProgress }) {
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  arrayBuffer.fileStart = 0;

  const mp4 = createFile(true);
  const extracted = [];
  let trackInfo = null;

  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error("解析 MP4 超时")), 20000);
    mp4.onError = (error) => {
      clearTimeout(timer);
      finish(new Error(typeof error === "string" ? error : "MP4 解析失败"));
    };
    mp4.onReady = (info) => {
      trackInfo = (info.tracks || []).find((track) => track.video);
      if (!trackInfo) {
        clearTimeout(timer);
        finish(new Error("文件里没有视频轨"));
        return;
      }
      mp4.onSamples = (_id, _user, samples) => {
        extracted.push.apply(extracted, samples);
      };
      mp4.setExtractionOptions(trackInfo.id, null, {
        nbSamples: trackInfo.nb_samples || 1000,
      });
      mp4.start();
    };
    try {
      mp4.appendBuffer(arrayBuffer);
      mp4.flush();
    } catch (error) {
      clearTimeout(timer);
      finish(error);
      return;
    }
    setTimeout(() => {
      clearTimeout(timer);
      finish();
    }, 0);
  });

  if (!trackInfo || !extracted.length) {
    throw new Error("没有提取到视频帧");
  }

  const trackSec = trackInfo.timescale ? trackInfo.duration / trackInfo.timescale : 0;
  const last = extracted[extracted.length - 1];
  const sampleSec = last.timescale ? (last.cts + last.duration) / last.timescale : 0;
  if (Math.max(trackSec, sampleSec) > MAX_DURATION_SEC + 0.35) {
    const error = new Error("视频超过 15 秒，改为保存原始 MP4");
    error.code = "TOO_LONG";
    throw error;
  }

  const description = descriptionBytes(mp4, trackInfo.id);
  const size = targetSize(trackInfo.video.width, trackInfo.video.height, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const frames = [];
  let decodeError = null;
  const decoder = new VideoDecoder({
    output(frame) {
      try {
        if (frame.timestamp > (MAX_DURATION_SEC + 0.2) * 1e6) return;
        ctx.drawImage(frame, 0, 0, size.width, size.height);
        const image = ctx.getImageData(0, 0, size.width, size.height);
        frames.push({
          timestamp: frame.timestamp,
          duration: frame.duration || 0,
          data: image.data,
        });
      } finally {
        frame.close();
      }
    },
    error(error) {
      decodeError = error || new Error("视频解码失败");
    },
  });

  try {
    const config = {
      codec: trackInfo.codec,
      codedWidth: trackInfo.video.width,
      codedHeight: trackInfo.video.height,
      description: description,
    };
    const support = await VideoDecoder.isConfigSupported(config);
    if (!support.supported) {
      throw new Error("浏览器无法解码 " + trackInfo.codec);
    }
    decoder.configure(config);

    const ordered = extracted.slice().sort((a, b) => a.dts - b.dts || a.cts - b.cts);
    for (let i = 0; i < ordered.length; i++) {
      const sample = ordered[i];
      if (sample.cts / sample.timescale > MAX_DURATION_SEC + 0.2) break;
      decoder.decode(new EncodedVideoChunk({
        type: sample.is_sync ? "key" : "delta",
        timestamp: Math.round((sample.cts * 1e6) / sample.timescale),
        duration: Math.round((sample.duration * 1e6) / sample.timescale),
        data: new Uint8Array(sample.data),
      }));
      if (decodeError) throw decodeError;
      if (i % 4 === 0) {
        onProgress({ phase: "decode", ratio: i / ordered.length });
        await yieldToBrowser();
      }
    }
    await decoder.flush();
    if (decodeError) throw decodeError;
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }

  frames.sort((a, b) => a.timestamp - b.timestamp);
  return {
    frames: limitFrames(frames),
    width: size.width,
    height: size.height,
  };
}

function descriptionBytes(mp4, trackId) {
  const trak = mp4.getTrackById(trackId);
  const entry = trak && trak.mdia && trak.mdia.minf && trak.mdia.minf.stbl && trak.mdia.minf.stbl.stsd && trak.mdia.minf.stbl.stsd.entries && trak.mdia.minf.stbl.stsd.entries[0];
  const box = entry && (entry.avcC || entry.hvcC || entry.vpcC || entry.av1C);
  if (!box || typeof box.write !== "function") {
    throw new Error("缺少解码器描述信息");
  }
  const stream = new DataStream(undefined, 0, DataStream.BIG_ENDIAN);
  box.write(stream);
  const written = stream.position || stream.byteLength || stream.buffer.byteLength;
  if (!written || written <= 8) throw new Error("解码器描述信息无效");
  return new Uint8Array(new Uint8Array(stream.buffer, 8, written - 8));
}

function targetSize(srcW, srcH, maxEdge) {
  const width = srcW || maxEdge;
  const height = srcH || maxEdge;
  const edge = Math.max(width, height);
  if (edge <= maxEdge) return { width: width, height: height };
  const scale = maxEdge / edge;
  return {
    width: Math.max(2, Math.round(width * scale)),
    height: Math.max(2, Math.round(height * scale)),
  };
}

function limitFrames(frames) {
  if (frames.length <= MAX_FRAMES) return frames;
  const picked = [];
  for (let group = 0; group < MAX_FRAMES; group++) {
    const start = Math.floor((group * frames.length) / MAX_FRAMES);
    const end = Math.floor(((group + 1) * frames.length) / MAX_FRAMES);
    let duration = 0;
    for (let i = start; i < end; i++) duration += frames[i].duration || 0;
    picked.push({
      timestamp: frames[start].timestamp,
      duration: duration,
      data: frames[start].data,
    });
  }
  return picked;
}

async function encodeGif({ frames, width, height }, onProgress) {
  const sample = samplePixels(frames, width, height);
  const palette = quantize(sample, 256, { format: "rgb565" });
  if (!palette.length) throw new Error("无法生成调色板");
  const lookup = buildLookup(palette);
  const gif = GIFEncoder({ initialCapacity: Math.min(width * height, 1024 * 1024) });

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const index = ditherFloyd(frame.data, width, height, palette, lookup, 0.85);
    const delay = Math.max(20, Math.round((frame.duration || 100000) / 1000));
    gif.writeFrame(index, width, height, {
      palette: i === 0 ? palette : null,
      delay: delay,
      repeat: 0,
      dispose: 1,
    });
    if (i % 2 === 0) {
      onProgress({ phase: "encode", ratio: i / frames.length });
      await yieldToBrowser();
    }
  }

  gif.finish();
  return new Uint8Array(gif.bytes());
}

function samplePixels(frames, width, height) {
  const stride = 6;
  const rough = frames.length * Math.ceil(width / stride) * Math.ceil(height / stride) * 2;
  const capacity = Math.max(64, Math.min(120000, rough));
  const out = new Uint8Array(capacity * 4);
  let offset = 0;

  function pushPixel(data, pixelIndex) {
    if (offset + 4 > out.length) return;
    const p = pixelIndex * 4;
    out[offset++] = data[p];
    out[offset++] = data[p + 1];
    out[offset++] = data[p + 2];
    out[offset++] = 255;
  }

  for (let f = 0; f < frames.length; f++) {
    const data = frames[f].data;
    const prev = f > 0 ? frames[f - 1].data : null;
    for (let y = 0; y < height; y += stride) {
      for (let x = 0; x < width; x += stride) {
        const pixel = y * width + x;
        pushPixel(data, pixel);
        if (!prev) continue;
        const p = pixel * 4;
        const dr = data[p] - prev[p];
        const dg = data[p + 1] - prev[p + 1];
        const db = data[p + 2] - prev[p + 2];
        if (dr * dr + dg * dg + db * db > 900) pushPixel(data, pixel);
      }
    }
  }

  if (offset < 4) throw new Error("没有可用的颜色样本");
  return new Uint8Array(out.subarray(0, offset));
}

function buildLookup(palette) {
  const lookup = new Uint8Array(65536);
  const count = palette.length;
  const pr = new Int16Array(count);
  const pg = new Int16Array(count);
  const pb = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    pr[i] = palette[i][0];
    pg[i] = palette[i][1];
    pb[i] = palette[i][2];
  }
  for (let key = 0; key < 65536; key++) {
    const r = (key >> 11) << 3;
    const g = ((key >> 5) & 63) << 2;
    const b = (key & 31) << 3;
    let best = 0;
    let bestD = 1e12;
    for (let i = 0; i < count; i++) {
      const dr = r - pr[i];
      const dg = g - pg[i];
      const db = b - pb[i];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) {
        bestD = d;
        best = i;
        if (d === 0) break;
      }
    }
    lookup[key] = best;
  }
  return lookup;
}

function ditherFloyd(rgba, width, height, palette, lookup, strength) {
  const count = width * height;
  const rch = new Float32Array(count);
  const gch = new Float32Array(count);
  const bch = new Float32Array(count);
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    rch[i] = rgba[p];
    gch[i] = rgba[p + 1];
    bch[i] = rgba[p + 2];
  }
  const index = new Uint8Array(count);
  const scale = strength / 16;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      let r = rch[i];
      let g = gch[i];
      let b = bch[i];
      if (r < 0) r = 0;
      else if (r > 255) r = 255;
      if (g < 0) g = 0;
      else if (g > 255) g = 255;
      if (b < 0) b = 0;
      else if (b > 255) b = 255;
      const key = ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
      const pi = lookup[key];
      index[i] = pi;
      const er = (r - palette[pi][0]) * scale;
      const eg = (g - palette[pi][1]) * scale;
      const eb = (b - palette[pi][2]) * scale;
      if (x + 1 < width) {
        rch[i + 1] += er * 7;
        gch[i + 1] += eg * 7;
        bch[i + 1] += eb * 7;
      }
      if (y + 1 < height) {
        const below = i + width;
        if (x > 0) {
          rch[below - 1] += er * 3;
          gch[below - 1] += eg * 3;
          bch[below - 1] += eb * 3;
        }
        rch[below] += er * 5;
        gch[below] += eg * 5;
        bch[below] += eb * 5;
        if (x + 1 < width) {
          rch[below + 1] += er;
          gch[below + 1] += eg;
          bch[below + 1] += eb;
        }
      }
    }
  }
  return index;
}

function averageLuma(frames) {
  let sum = 0;
  let count = 0;
  const step = 16;
  for (let f = 0; f < frames.length; f++) {
    const data = frames[f].data;
    for (let i = 0; i < data.length; i += 4 * step) {
      sum += data[i] + data[i + 1] + data[i + 2];
      count += 3;
    }
  }
  return count ? sum / count : 0;
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
