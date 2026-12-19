const $ = (id) => document.getElementById(id);

const MESSAGES = {
  ready: ["Anagram is running", ""],
  starting: ["Starting Anagram…", "The first start can take a minute or two. Posts are checked once it's ready."],
  nohelper: ["Anagram server is off", "Run install-helper.cmd once so this icon can start it, or run start-server.cmd."],
  failed: ["Anagram didn't start", "Run start-server.cmd to see why."],
};

async function watchServer() {
  const { state } = await chrome.runtime.sendMessage({ type: "ensure" });
  [$("state").textContent, $("detail").textContent] = MESSAGES[state] ?? MESSAGES.failed;
  if (state === "starting") setTimeout(watchServer, 1500);
}
watchServer();

chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  try {
    const s = await chrome.tabs.sendMessage(tab.id, { type: "stats" });
    $("page").textContent =
      `This tab: ${s.found} posts seen, ${s.short} under 50 words (skipped), ` +
      `${s.checked} checked, ${s.flagged} flagged.`;
  } catch {
    $("page").textContent = "Reload this tab to check its posts.";
  }
});
