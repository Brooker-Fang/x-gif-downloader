"use strict";

const assert = require("assert");
const {
  createCatalog,
  cleanupUrl,
  canonicalTweetVideoUrl,
  resolveFromSignals,
  variantScore,
} = require("../src/media.js");

const GIF_URL = "https://video.twimg.com/tweet_video/HY2b6guWAAAyiZ8.mp4";
const POSTER = "https://pbs.twimg.com/tweet_video_thumb/HY2b6guWAAAyiZ8?format=jpg&name=large";

function testCleanupAndCanonical() {
  const escaped = String.raw`{\"type\":\"animated_gif\",\"url\":\"https:\/\/video.twimg.com\/tweet_video\/HY2b6guWAAAyiZ8.mp4\"}`;
  assert.strictEqual(cleanupUrl(escaped), GIF_URL);
  assert.strictEqual(cleanupUrl("blob:https://x.com/abc"), null);
  assert.strictEqual(cleanupUrl("https://evil.example/tweet_video/HY2b6guWAAAyiZ8.mp4"), null);
  assert.strictEqual(cleanupUrl("https://video.twimg.com/tweet_video/HY2b6guWAAAyiZ8.m3u8"), null);
  assert.strictEqual(canonicalTweetVideoUrl("HY2b6guWAAAyiZ8"), GIF_URL);
  assert.strictEqual(canonicalTweetVideoUrl("../etc"), null);
}

function testEscapedGifIngestAndPosterFallback() {
  const escaped = String.raw`{\"type\":\"animated_gif\",\"media_url_https\":\"https://pbs.twimg.com/tweet_video_thumb/HY2b6guWAAAyiZ8.jpg\",\"video_info\":{\"variants\":[{\"content_type\":\"video/mp4\",\"url\":\"https:\/\/video.twimg.com\/tweet_video\/HY2b6guWAAAyiZ8.mp4\"}]}}`;
  const catalog = createCatalog();
  catalog.ingest(escaped);
  const record = catalog.get("tv:HY2b6guWAAAyiZ8");
  assert.ok(record);
  assert.strictEqual(record.kind, "animated_gif");
  assert.strictEqual(record.url, GIF_URL);

  const fromBlob = resolveFromSignals({
    src: "blob:https://x.com/54ce33b7-7075-4f31-a8a6-745b3c142c84",
    poster: POSTER,
    duration: NaN,
    hasGifBadge: false,
    catalog: createCatalog(),
  });
  assert.strictEqual(fromBlob.url, GIF_URL);
  assert.strictEqual(fromBlob.kind, "animated_gif");
  assert.deepStrictEqual(fromBlob.candidates, [GIF_URL]);
}

function testDirectSrcWins() {
  const tagged = GIF_URL + "?tag=12";
  const resolved = resolveFromSignals({
    src: tagged,
    poster: POSTER,
    duration: 2.6,
    hasGifBadge: true,
    catalog: createCatalog(),
  });
  assert.strictEqual(resolved.url, tagged);
  assert.strictEqual(resolved.candidates[resolved.candidates.length - 1], GIF_URL);
  assert.strictEqual(resolved.id, "HY2b6guWAAAyiZ8");
}

function testVariantChoiceAndLongVideo() {
  const text = JSON.stringify({
    type: "video",
    duration_millis: 59513,
    variants: [
      { content_type: "application/x-mpegURL", url: "https://video.twimg.com/amplify_video/2129634042836598784/pl/a.m3u8?tag=29" },
      { content_type: "video/mp4", url: "https://video.twimg.com/amplify_video/2129634042836598784/vid/avc1/320x568/a.mp4?tag=29" },
      { content_type: "video/mp4", url: "https://video.twimg.com/amplify_video/2129634042836598784/vid/avc1/480x852/b.mp4?tag=29" },
      { content_type: "video/mp4", url: "https://video.twimg.com/amplify_video/2129634042836598784/vid/avc1/720x1280/c.mp4?tag=29" },
    ],
  });
  const catalog = createCatalog();
  catalog.ingest(text);
  const record = catalog.get("av:2129634042836598784");
  assert.ok(record);
  assert.strictEqual(record.url, "https://video.twimg.com/amplify_video/2129634042836598784/vid/avc1/720x1280/c.mp4?tag=29");
  assert.strictEqual(record.durationMs, 59513);
  assert.ok(variantScore(record.url) > variantScore("https://video.twimg.com/amplify_video/1/vid/avc1/480x852/b.mp4"));
  assert.ok(variantScore(record.url) > variantScore("https://video.twimg.com/amplify_video/1/vid/avc1/1920x1080/d.mp4"));

  assert.strictEqual(resolveFromSignals({
    src: "blob:https://x.com/long",
    poster: "https://pbs.twimg.com/amplify_video_thumb/2129634042836598784/img/LGwO1cbCyFgeNFMq?format=jpg&name=medium",
    duration: NaN,
    hasGifBadge: false,
    catalog: catalog,
  }), null);

  const short = resolveFromSignals({
    src: "https://video.twimg.com/ext_tw_video/99887766/pu/vid/480x480/clip.mp4",
    poster: "",
    duration: 8.2,
    hasGifBadge: false,
    catalog: createCatalog(),
  });
  assert.strictEqual(short.kind, "video");
  assert.strictEqual(short.url, "https://video.twimg.com/ext_tw_video/99887766/pu/vid/480x480/clip.mp4");

  assert.strictEqual(resolveFromSignals({
    src: "https://video.twimg.com/ext_tw_video/99887766/pu/vid/720x1280/long.mp4",
    poster: "",
    duration: 40,
    hasGifBadge: false,
    catalog: createCatalog(),
  }), null);
}

function testEscapedAmpersand() {
  const raw = String.raw`https:\/\/video.twimg.com\/amplify_video\/2129634042836598784\/vid\/avc1\/480x852\/b.mp4?tag=29\u0026v=cfc`;
  assert.strictEqual(
    cleanupUrl(raw),
    "https://video.twimg.com/amplify_video/2129634042836598784/vid/avc1/480x852/b.mp4?tag=29&v=cfc"
  );
}

testCleanupAndCanonical();
testEscapedGifIngestAndPosterFallback();
testDirectSrcWins();
testVariantChoiceAndLongVideo();
testEscapedAmpersand();
console.log("media tests passed");
