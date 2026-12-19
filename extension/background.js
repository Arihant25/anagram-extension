// Pages can't reach the local server directly, so the page scripts ask here.
const SERVER = "http://127.0.0.1:8765";

const HELPER = "com.anagram.server"; // registered by install-helper.cmd
let lastLaunch = 0;

// Reports whether the server is ready, and starts it if it's off.
async function ensureServer() {
  try {
    const health = await (await fetch(`${SERVER}/health`)).json();
    return { state: health.ready === false ? "starting" : "ready" };
  } catch {
    if (Date.now() - lastLaunch < 30000) return { state: "starting" }; // give it time to open its port
    lastLaunch = Date.now();
    try {
      const r = await chrome.runtime.sendNativeMessage(HELPER, { type: "start" });
      return { state: r.state === "failed" ? "failed" : "starting" };
    } catch {
      lastLaunch = 0;
      return { state: "nohelper" };
    }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "twitter" && sender.tab) {
    // Twitter is checked automatically, so there the icon shows counts instead.
    chrome.action.setPopup({ tabId: sender.tab.id, popup: "popup.html" });
    return;
  }
  if (msg?.type === "ensure") {
    ensureServer().then(reply);
    return true;
  }
  if (msg?.type !== "score") return;
  fetch(`${SERVER}/score`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: msg.text }),
  })
    .then(async (r) => reply(r.ok ? await r.json() : { error: r.status === 503 ? "starting" : `server ${r.status}` }))
    .catch(() => reply({ error: "offline" }));
  return true; // reply asynchronously
});

// Clicking the icon grants access to that one tab (activeTab) until it leaves the site.
async function scanTab(tab) {
  const target = { tabId: tab.id };
  try {
    await chrome.scripting.insertCSS({ target, files: ["scan.css"] });
    await chrome.scripting.executeScript({ target, files: ["files.js", "scan.js"] });
  } catch {
    // Chrome's own pages, the Web Store and some PDFs can't be read by extensions.
    chrome.action.setBadgeText({ ...target, text: "×" });
    chrome.action.setTitle({ ...target, title: "Chrome doesn't allow scanning this page" });
  }
}
chrome.action.onClicked.addListener(scanTab);

// The server has no window, so it's stopped from the icon's right-click menu.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "stop", title: "Stop Anagram server", contexts: ["action"] });
});
async function stopServer() {
  await fetch(`${SERVER}/stop`, { method: "POST" }).catch(() => {}); // already off
  lastLaunch = 0; // the next click may start it straight away
}
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === "stop") stopServer();
});
