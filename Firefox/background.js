// Compatibility declaration: adapt for Firefox (browser) and Chrome/Edge (chrome)
const browserAPI = typeof browser !== "undefined" ? browser : chrome;

// Initiate download in background page: closing popup cancels blobs created in its document
browserAPI.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== "export-md") {
    return false;
  }

  // Execute async download flow immediately
  (async () => {
    try {
      const { mdText } = message;
      if (typeof mdText !== "string") {
        sendResponse({ ok: false, error: "Invalid exported content (not a string format)" });
        return;
      }

      // 延续 Blob 的 UTF-8 转换行为，把孤立代理码元替换为 U+FFFD。
      const text = mdText.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
      const url = `data:text/markdown;charset=utf-8,${encodeURIComponent(text)}`;

      await browserAPI.downloads.download({
        url,
        filename: `Gemini_Export_${Date.now()}.md`,
        saveAs: true,
      });

      sendResponse({ ok: true });
    } catch (e) {
      console.error("Background download error:", e);
      sendResponse({ ok: false, error: e.message || "Failed to invoke browser download component" });
    }
  })();

  // Return true to keep message channel open for async response (sendResponse)
  return true;
});
