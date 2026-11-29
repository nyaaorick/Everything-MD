// Compatibility declaration: adapt for Firefox (browser) and Chrome/Edge (chrome)
const browserAPI = typeof browser !== "undefined" ? browser : chrome;
const canCreateObjectURL = typeof URL.createObjectURL === "function";
const downloadUrls = new Map();

function releaseDownloadUrl(id) {
  const url = downloadUrls.get(id);
  if (url) {
    downloadUrls.delete(id);
    URL.revokeObjectURL(url);
  }
}

async function releaseFinishedDownloadUrl(id) {
  if (!downloadUrls.has(id)) return;

  try {
    const [download] = await browserAPI.downloads.search({ id });
    if (!download || download.state === "complete" ||
        (download.state === "interrupted" && !download.canResume)) {
      releaseDownloadUrl(id);
    }
  } catch (e) {
    console.error("查询下载状态失败", e);
  }
}

if (canCreateObjectURL) {
  browserAPI.downloads.onChanged.addListener(({ id, state, canResume }) => {
    if (state?.current === "complete") {
      releaseDownloadUrl(id);
    } else if (state?.current === "interrupted" || canResume?.current === false) {
      // Firefox 也会把暂停报告为 interrupted，可继续的下载仍需要对象 URL。
      void releaseFinishedDownloadUrl(id);
    }
  });
}

// Initiate download in background page: closing popup cancels blobs created in its document
browserAPI.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== "export-md") {
    return false;
  }

  // Execute async download flow immediately
  (async () => {
    let objectUrl;
    let id;
    try {
      const { mdText } = message;
      if (typeof mdText !== "string") {
        sendResponse({ ok: false, error: "Invalid exported content (not a string format)" });
        return;
      }

      let url;
      if (canCreateObjectURL) {
        const blob = new Blob([mdText], { type: "text/markdown;charset=utf-8" });
        objectUrl = URL.createObjectURL(blob);
        url = objectUrl;
      } else {
        // 延续 Blob 的 UTF-8 转换行为，把孤立代理码元替换为 U+FFFD。
        const text = mdText.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
        url = `data:text/markdown;charset=utf-8,${encodeURIComponent(text)}`;
      }

      id = await browserAPI.downloads.download({
        url,
        filename: `Gemini_Export_${Date.now()}.md`,
        saveAs: true,
      });
    } catch (e) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      console.error("Background download error:", e);
      sendResponse({ ok: false, error: e.message || "Failed to invoke browser download component" });
      return;
    }

    if (objectUrl) {
      downloadUrls.set(id, objectUrl);
      // 短下载可能在 download() 返回 ID 前就已结束。
      void releaseFinishedDownloadUrl(id);
    }

    sendResponse({ ok: true });
  })();

  // Return true to keep message channel open for async response (sendResponse)
  return true;
});
