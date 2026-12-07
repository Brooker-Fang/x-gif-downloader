"use strict";

/*
 * Runs in the page's main world so it can see X's API responses.
 * It only forwards text that mentions video.twimg.com. It does not change responses.
 */
(function () {
  if (window.__xgifInjected) return;
  window.__xgifInjected = true;

  function report(text) {
    if (!text || text.indexOf("video.twimg.com") === -1) return;
    try {
      window.postMessage({ source: "xgif", text: String(text).slice(0, 2000000) }, "*");
    } catch (_error) {}
  }

  function maybeReportUrl(url) {
    try {
      const value = typeof url === "string" ? url : url && url.url;
      if (value && String(value).indexOf("/i/api/") !== -1 || (value && String(value).indexOf("graphql") !== -1)) {
        return true;
      }
    } catch (_error) {}
    return false;
  }

  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function () {
      const args = arguments;
      return originalFetch.apply(this, args).then((response) => {
        try {
          const input = args[0];
          const url = typeof input === "string" ? input : input && input.url;
          if (maybeReportUrl(url)) {
            response.clone().text().then(report).catch(function () {});
          }
        } catch (_error) {}
        return response;
      });
    };
  }

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__xgifUrl = url;
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      try {
        if (!maybeReportUrl(this.__xgifUrl)) return;
        report(this.responseText);
      } catch (_error) {}
    });
    return originalSend.apply(this, arguments);
  };
})();
