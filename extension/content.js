(() => {
  // Twitter serves two layouts: the older one marks post text with a test id,
  // the newer one only with lang + dir="auto" (names and handles have no lang).
  const POST_TEXT = 'article [data-testid="tweetText"], article div[lang][dir="auto"]';
  const MIN_WORDS = 50; // Anagram declines anything shorter
  const RETRY_MS = 15000; // after the server was unreachable
  const results = new Map(); // text -> Promise of result
  const posts = new Map(); // post text element -> { key, badge, restores, parts, ranges }
  const stats = { found: 0, short: 0, checked: 0, flagged: 0, offline: false };
  let pausedUntil = 0;

  // Highlights tint text without touching Twitter's own elements.
  const tints = { AG: new Highlight(), AA: new Highlight() };
  CSS.highlights.set("anagram-ag", tints.AG);
  CSS.highlights.set("anagram-aa", tints.AA);

  async function request(text) {
    try {
      return (await chrome.runtime.sendMessage({ type: "score", text })) ?? { error: "no reply" };
    } catch {
      return { error: "offline" }; // also when the extension was just reloaded
    }
  }

  function score(text) {
    if (!results.has(text)) {
      const p = request(text);
      results.set(text, p);
      p.then((r) => {
        stats.offline = Boolean(r.error);
        if (stats.offline) {
          results.delete(text);
          pausedUntil = Date.now() + RETRY_MS;
          setTimeout(schedule, RETRY_MS + 100);
        }
      });
    }
    return results.get(text);
  }

  // The post's text plus where each piece of it sits in the page.
  function readText(el) {
    const pieces = [];
    let text = "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        pieces.push({ node: n, start: text.length, end: text.length + n.data.length });
        text += n.data;
      } else if (n.tagName === "IMG") {
        text += n.alt; // emoji
      } else if (n.tagName === "BR") {
        text += "\n";
      }
    }
    return { text, pieces };
  }

  function clearTint(post) {
    for (const [label, range] of post.ranges) tints[label].delete(range);
    post.ranges = [];
  }

  function tint(post, pieces) {
    clearTint(post);
    for (const [start, end, label] of post.parts) {
      for (const p of pieces) {
        const a = Math.max(start, p.start);
        const b = Math.min(end, p.end);
        if (a >= b || !tints[label]) continue;
        const range = new Range();
        range.setStart(p.node, a - p.start);
        range.setEnd(p.node, b - p.start);
        tints[label].add(range);
        post.ranges.push([label, range]);
      }
    }
  }

  function setBadge(el, post, kind, label, title) {
    post.badge?.remove();
    post.badge = null;
    post.restores = 0;
    if (!kind) return;
    const badge = document.createElement("div");
    badge.className = `anagram-badge anagram-${kind}`;
    badge.textContent = label;
    badge.title = title;
    el.after(badge);
    post.badge = badge;
  }

  // Twitter re-renders while loading and can drop the badge or swap the text nodes.
  function restore(el, post, pieces) {
    if (post.badge && !post.badge.isConnected && post.restores < 5) {
      post.restores++;
      el.after(post.badge);
    }
    if (post.ranges.some(([, r]) => r.collapsed || !el.contains(r.startContainer))) tint(post, pieces);
  }

  function isTruncated(el) {
    const box = el.parentElement;
    if (!box) return false;
    if (box.querySelector('[data-testid="tweet-text-show-more-link"]')) return true;
    return [...box.querySelectorAll("button, a")].some((b) => b.textContent.trim() === "Show more");
  }

  function show(el, post, r, pieces, truncated) {
    const partial = truncated ? " Only the visible part was checked; click Show more to check it all." : "";
    if (r.verdict === "AI" || r.verdict === "Mixed") {
      const share = Math.round(r.ai_share * 100);
      stats.flagged++;
      setBadge(
        el,
        post,
        r.verdict.toLowerCase(),
        `${r.verdict === "AI" ? "Likely AI" : "Part AI?"} · ${share}%`,
        `Red text: labelled AI-generated. Yellow text: labelled AI-assisted. ` +
          `This is an estimate, not proof, and the edges are approximate.${partial}`
      );
      post.parts = r.parts ?? [];
      tint(post, pieces);
    } else if (r.verdict === "Human") {
      setBadge(el, post, "none", "No AI found", `Anagram can miss AI text, so this is not proof of a human writer.${partial}`);
    } else {
      setBadge(el, post, null); // declined, for example not English
    }
  }

  async function check(el) {
    const { text, pieces } = readText(el);
    const truncated = isTruncated(el);
    const key = `${truncated}|${text}`;
    const old = posts.get(el);
    if (old?.key === key) return restore(el, old, pieces);

    const long = text.trim().split(/\s+/).length >= MIN_WORDS;
    if (long && Date.now() < pausedUntil) return;
    if (old) {
      clearTint(old);
      old.badge?.remove();
    }
    const post = { key, badge: null, restores: 0, parts: [], ranges: [] };
    posts.set(el, post);

    if (!long) {
      stats.found++;
      stats.short++;
      if (truncated) setBadge(el, post, "none", "Show more to check for AI", "Anagram needs at least 50 words.");
      return;
    }
    setBadge(el, post, "loading", "Checking for AI…", "Anagram is reading this post on your PC.");
    const r = await score(text);
    if (posts.get(el) !== post) return; // text changed or post left the page
    if (r.error) {
      if (r.error === "starting") setBadge(el, post, "loading", "Waiting for Anagram to start…", "The model is loading.");
      else setBadge(el, post, "none", "Anagram server is off", "Click the extension's icon to start it.");
      post.key = null; // try again on a later scan
      return;
    }
    stats.found++;
    stats.checked++;
    show(el, post, r, readText(el).pieces, truncated);
  }

  function scan() {
    for (const [el, post] of posts) {
      if (!el.isConnected) {
        clearTint(post);
        posts.delete(el);
      }
    }
    document.querySelectorAll(POST_TEXT).forEach(check);
  }

  let timer = null;
  function schedule() {
    if (timer === null) {
      timer = setTimeout(() => {
        timer = null;
        scan();
      }, 400);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === "stats") reply(stats);
  });

  chrome.runtime.sendMessage({ type: "twitter" }).catch(() => {}); // icon shows counts in this tab

  new MutationObserver(schedule).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  schedule();
})();
