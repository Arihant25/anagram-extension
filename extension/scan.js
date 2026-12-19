// Injected when the toolbar icon is clicked: scans the page's text and tints the AI parts.
(() => {
  globalThis.anagramScan?.stop(); // a second click starts over

  const MIN_WORDS = 50; // Anagram declines anything shorter
  const GROUP_WORDS = 100; // scan in small parts, so each is tinted as soon as it is done
  const MIN_BLOCK_WORDS = 8; // leaves out menus, buttons and labels
  const SKIP =
    "nav, footer, script, style, noscript, template, svg, math, code, pre, textarea, input, select, button, " +
    '[contenteditable=""], [contenteditable="true"], [role="navigation"], [role="menu"], [aria-hidden="true"], #anagram-panel';
  const NEVER = "script, style, noscript, template, svg, math, code, pre, textarea, input, select, button, #anagram-panel";
  const CONTENT = ".markdown-body, article, main, [role='main']";
  const SECTION = 'article, [role="article"], section, main, aside, blockquote, td, dialog, body';

  const tints = { AG: new Highlight(), AA: new Highlight() };
  CSS.highlights.set("anagram-page-ag", tints.AG);
  CSS.highlights.set("anagram-page-aa", tints.AA);

  const file = globalThis.anagramFile?.() ?? null; // the open file, when the page is showing one
  let stopped = false;
  const countWords = (s) => s.trim().split(/\s+/).filter(Boolean).length;

  // Paragraph-like blocks in reading order, each with the text nodes it is made of.
  function readBlocks(root = document.body, skip = SKIP) {
    const hidden = (el) =>
      // Wrappers with display: contents have no box of their own, but what's inside them still shows.
      el.checkVisibility?.() === false && getComputedStyle(el).display !== "contents";
    const isBlock = new Map();
    const blockOf = (node) => {
      let el = node.parentElement;
      while (el && el !== document.body) {
        if (!isBlock.has(el)) isBlock.set(el, !/^(inline|contents|ruby)/.test(getComputedStyle(el).display));
        if (isBlock.get(el)) break;
        el = el.parentElement;
      }
      return el ?? document.body;
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.nodeType === Node.ELEMENT_NODE && (n.matches(skip) || hidden(n))
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    const blocks = [];
    let current = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.tagName === "BR" && current) current.text += "\n";
        continue;
      }
      const el = blockOf(n);
      if (current?.el !== el) {
        current = { el, text: "", linked: 0, pieces: [] };
        blocks.push(current);
      }
      // Line breaks in the HTML source are just spaces; keep the length so offsets still match.
      const data = n.data.replace(/\s/g, " ");
      current.pieces.push({ node: n, start: current.text.length });
      current.text += data;
      if (n.parentElement.closest("a")) current.linked += data.trim().length;
    }
    const prose = blocks.filter((b) => b.linked < 0.6 * b.text.trim().length);
    // READMEs and other Markdown are all content, so their short lines and bullets count too.
    const kept = prose.filter((b) => countWords(b.text) >= (b.el.closest(".markdown-body") ? 2 : MIN_BLOCK_WORDS));
    return kept.map((b) => ({
      section: b.el.closest(".markdown-body") ?? b.el.closest(SECTION),
      text: b.text,
      pieces: b.pieces.map((p) => ({ ...p, end: p.start + p.node.data.length })),
    }));
  }

  function readGroups() {
    const usable = (blocks) => group(blocks).filter((g) => g.words >= MIN_WORDS);
    if (file) return usable(file.blocks.filter((b) => countWords(b.text) >= (file.isCode ? 5 : 2)));
    const found = usable(readBlocks());
    if (found.length) return found;
    // Some sites mark the whole page as hidden or as a menu. Go straight to the main content instead.
    const roots = [...document.querySelectorAll(CONTENT)].filter((el) => !el.parentElement.closest(CONTENT));
    return usable((roots.length ? roots : [document.body]).flatMap((el) => readBlocks(el, NEVER)));
  }

  // Neighbouring blocks from the same section, long enough to score.
  function group(blocks) {
    const groups = [];
    let current = null;
    for (const b of blocks) {
      const section = b.section;
      if (!current || current.section !== section || current.words >= GROUP_WORDS) {
        current = { section, words: 0, text: "", pieces: [] };
        groups.push(current);
      }
      if (current.text) current.text += "\n\n";
      const offset = current.text.length;
      for (const p of b.pieces) {
        current.pieces.push({ ...p, start: offset + p.start, end: offset + p.end });
      }
      current.text += b.text;
      current.words += countWords(b.text);
    }
    // A short tail belongs with the piece before it.
    return groups.reduce((out, g) => {
      const last = out.at(-1);
      if (last && last.section === g.section && g.words < MIN_WORDS) {
        const offset = last.text.length + 2;
        last.text += "\n\n" + g.text;
        last.words += g.words;
        for (const p of g.pieces) last.pieces.push({ ...p, start: p.start + offset, end: p.end + offset });
      } else out.push(g);
      return out;
    }, []);
  }

  const inFile = []; // [start, end, label] in the open file

  function addRange(label, range) {
    if (range.toString().trim()) tints[label].add(range);
  }

  // Tints the AI parts. Returns a function that scrolls to the first one.
  function tint(group, parts) {
    let first = null;
    for (const [start, end, label] of parts) {
      for (const p of group.pieces) {
        const a = Math.max(start, p.start);
        const b = Math.min(end, p.end);
        if (a >= b || !tints[label]) continue;
        if (file) {
          const from = p.source + a - p.start;
          const to = p.source + b - p.start;
          inFile.push([from, to, label]);
          for (const range of file.ranges(from, to)) addRange(label, range);
          first ??= () => file.scrollTo(from);
        } else if (b - p.start <= p.node.data.length) {
          const range = new Range();
          range.setStart(p.node, a - p.start);
          range.setEnd(p.node, b - p.start);
          addRange(label, range);
          if (range.toString().trim()) {
            first ??= () => range.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        }
      }
    }
    return first;
  }

  // GitHub draws long files as you scroll, so tint lines again as they appear.
  let redraw = null;
  const watcher = new MutationObserver(() => {
    clearTimeout(redraw);
    redraw = setTimeout(() => {
      if (!file.stillOpen()) return stop(); // moved on to another file
      tints.AG.clear();
      tints.AA.clear();
      for (const [from, to, label] of inFile) for (const range of file.ranges(from, to)) addRange(label, range);
    }, 150);
  });
  if (file?.container) watcher.observe(file.container, { childList: true, subtree: true });

  // A small results panel, isolated from the page's own styles.
  const host = document.createElement("div");
  host.id = "anagram-panel";
  host.style.cssText = "all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      .box { width: 270px; box-sizing: border-box; padding: 12px 14px; border-radius: 8px; background: #fff; color: #1c2126;
        border: 1px solid #c3c9ce; box-shadow: 0 4px 16px rgba(0,0,0,.22); font: 14px/1.4 system-ui, sans-serif; }
      .top { display: flex; justify-content: space-between; align-items: start; gap: 8px; }
      #title { font-weight: 600; } #detail { margin: 4px 0 0; color: #4b555e; font-size: 13px; }
      progress { width: 100%; height: 6px; margin-top: 8px; accent-color: #1d5fa8; }
      button { font: inherit; color: inherit; border: 1px solid #c3c9ce; border-radius: 6px; background: none; padding: 3px 10px; cursor: pointer; }
      button:hover { background: rgba(127,127,127,.15); }
      #close { border: 0; padding: 0 6px; font-size: 18px; line-height: 20px; } #next { margin-top: 8px; }
      [hidden] { display: none; }
      @media (prefers-color-scheme: dark) { .box { background: #1f2327; color: #eef1f3; border-color: #4b555e; } #detail { color: #b4bdc5; } button { border-color: #4b555e; } }
    </style>
    <div class="box" role="status">
      <div class="top"><span id="title"></span><button id="close" aria-label="Close and remove highlights">×</button></div>
      <p id="detail"></p><progress id="bar" max="1" value="0"></progress>
      <button id="next" hidden>Next AI part</button>
    </div>`;
  const $ = (id) => root.getElementById(id);
  const say = (title, detail) => {
    $("title").textContent = title;
    $("detail").textContent = detail;
  };

  function stop() {
    stopped = true;
    watcher.disconnect();
    clearTimeout(redraw);
    for (const [label, name] of [["AG", "anagram-page-ag"], ["AA", "anagram-page-aa"]]) {
      if (CSS.highlights.get(name) === tints[label]) CSS.highlights.delete(name);
    }
    host.remove();
  }
  $("close").onclick = stop;

  const flagged = [];
  let at = -1;
  $("next").onclick = () => {
    at = (at + 1) % flagged.length;
    flagged[at]();
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Starts the server if it's off and waits for the model to load. True once it can score.
  async function serverReady() {
    const began = Date.now();
    while (!stopped) {
      const { state } = await chrome.runtime.sendMessage({ type: "ensure" }).catch(() => ({ state: "reloaded" }));
      if (state === "ready") return true;
      if (state !== "starting" || Date.now() - began > 5 * 60000) {
        $("bar").hidden = true;
        if (state === "nohelper") say("Anagram server is off", "Run install-helper.cmd once so this icon can start it, or run start-server.cmd.");
        else if (state === "reloaded") say("Extension was updated", "Reload this page, then click the icon again.");
        else say("Anagram didn't start", "Run start-server.cmd to see why.");
        return false;
      }
      $("bar").removeAttribute("value");
      say("Starting Anagram…", "Loading the model. The first start can take a minute or two.");
      await sleep(1500);
    }
    return false;
  }

  async function score(text) {
    try {
      return (await chrome.runtime.sendMessage({ type: "score", text })) ?? { error: "no reply" };
    } catch {
      return { error: "offline" };
    }
  }

  async function run() {
    document.documentElement.append(host);
    say("Scanning for AI…", "Reading the page.");
    const groups = readGroups();
    if (!groups.length) {
      $("bar").hidden = true;
      return say(
        "Nothing to check",
        file?.isCode
          ? `The comments in ${file.name} come to fewer than 50 words. Anagram can't judge code itself.`
          : `Anagram needs a passage of at least 50 words of English text. (This page has ${countWords(document.body.innerText)} words; none were usable.)`
      );
    }
    if (!(await serverReady()) || stopped) return;
    $("bar").value = 0;
    let checkedWords = 0;
    let chars = 0;
    let aiChars = 0;
    for (const [i, g] of groups.entries()) {
      say("Scanning for AI…", `Part ${i + 1} of ${groups.length}. ${flagged.length} flagged so far.`);
      const r = await score(g.text);
      if (stopped) return;
      if (r.error) {
        $("bar").hidden = true;
        return r.error === "offline"
          ? say("Anagram stopped", "Click the icon to start it and scan again.")
          : say("Scan stopped", `The Anagram server reported a problem (${r.error}).`);
      }
      $("bar").value = (i + 1) / groups.length;
      if (!r.verdict) continue; // declined, for example not English
      checkedWords += g.words;
      chars += g.text.length;
      aiChars += r.ai_share * g.text.length;
      if (r.verdict !== "Human") {
        const first = tint(g, r.parts ?? []);
        if (first) flagged.push(first);
        $("next").hidden = !flagged.length;
      }
    }
    $("bar").hidden = true;
    if (!checkedWords) return say("Nothing to check", "No passage here was suitable English prose.");
    const words = checkedWords.toLocaleString();
    const what = !file ? "" : file.isCode ? ` of comments in ${file.name}, not the code` : ` in ${file.name}`;
    if (!flagged.length) {
      return say("No AI found", `Checked ${words} words${what}. Anagram can miss AI text, so this isn't proof.`);
    }
    const share = Math.max(1, Math.round((100 * aiChars) / chars));
    say(
      `About ${share}% looks like AI`,
      `Checked ${words} words${what}. Red: AI-generated. Yellow: AI-assisted. This is an estimate, not proof.`
    );
  }

  globalThis.anagramScan = { stop };
  run();
})();
