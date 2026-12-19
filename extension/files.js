// Reads the file open on the page (GitHub's file viewer, or a raw text file) for scan.js.
// Prose files are read whole. For code, only comments and docstrings: Anagram can't judge code.
globalThis.anagramFile = () => {
  const PROSE = /^(md|markdown|mdx|txt|text|rst|adoc|asciidoc|org|tex|log)$/;
  const STRING = `"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'`;
  const C_LIKE = {
    find: new RegExp(`${STRING}|\`(?:\\\\[\\s\\S]|[^\`\\\\])*\`|/\\*[\\s\\S]*?\\*/|//[^\\n]*`, "g"),
    comment: /^\/[/*]/,
    open: /^\s*(?:\/\*+!?|\*+(?!\/)|\/\/+!?)?[ \t]*/,
    close: /\s*(?:\*+\/)?\s*$/,
  };
  const HASH = {
    find: new RegExp(`"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|${STRING}|(?<!\\S)#[^\\n]*`, "g"),
    comment: /^(#|"""|''')/,
    open: /^\s*(?:#+!?|"""|''')?[ \t]*/,
    close: /\s*(?:"""|''')?\s*$/,
  };
  const MARKUP = { find: /<!--[\s\S]*?-->/g, comment: /^<!--/, open: /^\s*(?:<!--+)?[ \t]*/, close: /\s*(?:--+>)?\s*$/ };
  const DASH = {
    find: new RegExp(`${STRING}|--[^\\n]*|/\\*[\\s\\S]*?\\*/`, "g"),
    comment: /^(--|\/\*)/,
    open: /^\s*(?:--+|\/\*+|\*+(?!\/))?[ \t]*/,
    close: /\s*(?:\*+\/)?\s*$/,
  };
  const CODE = {};
  for (const [style, names] of [
    [C_LIKE, "js mjs cjs jsx ts tsx java c h cc cpp cxx hpp cs go rs swift kt kts scala dart php css scss less groovy gradle m mm proto zig sol"],
    [HASH, "py pyi pyx rb sh bash zsh yml yaml toml r jl pl pm ps1 psm1 mk cmake dockerfile makefile ex exs tf nix ini cfg conf"],
    [MARKUP, "html htm xml svg vue svelte"],
    [DASH, "sql lua hs elm ada"],
  ]) {
    for (const n of names.split(" ")) CODE[n] = style;
  }

  const name = decodeURIComponent(location.pathname.split("/").pop());
  const viewer = () => document.querySelector("#read-only-cursor-text-area");
  const raw = /^text\/(?!html)/.test(document.contentType) ? document.querySelector("body > pre") : null;
  const source = viewer()?.value || raw?.textContent;
  if (!source) return null;

  const lineStarts = [0];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  function lineAt(offset) {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // Page ranges for source[start, end) inside an element whose text begins at source offset `base`.
  function rangesIn(el, base, start, end) {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(), at = base; n && at < end; at += n.data.length, n = walker.nextNode()) {
      const a = Math.max(start, at);
      const b = Math.min(end, at + n.data.length);
      if (a >= b) continue;
      const range = new Range();
      range.setStart(n, a - at);
      range.setEnd(n, b - at);
      out.push(range);
    }
    return out;
  }
  // GitHub gives line 12 the id LC12. In long files, lines far off screen may not exist yet.
  function ranges(start, end) {
    if (raw) return rangesIn(raw, 0, start, end);
    const out = [];
    for (let i = lineAt(start); i < lineStarts.length && lineStarts[i] < end; i++) {
      const el = document.getElementById(`LC${i + 1}`);
      if (el) out.push(...rangesIn(el, lineStarts[i], start, Math.min(end, (lineStarts[i + 1] ?? source.length + 1) - 1)));
    }
    return out;
  }

  function scrollTo(offset) {
    const line = lineAt(offset);
    const first = ranges(offset, offset + 1)[0];
    if (first) return first.startContainer.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
    const any = document.querySelector('[id^="LC"]');
    if (!any) return;
    const box = any.getBoundingClientRect();
    const top = box.top + scrollY + (line + 1 - Number(any.id.slice(2))) * box.height;
    window.scrollTo({ top: top - innerHeight / 2 });
  }

  const ext = (name.includes(".") ? name.split(".").pop() : name).toLowerCase();
  const code = PROSE.test(ext) ? null : CODE[ext] ?? null;
  const blocks = []; // { text, pieces: [{ start, end, source }] }

  function addBlock(spans) {
    const block = { text: "", pieces: [] };
    for (const [a, b] of spans) {
      if (block.text) block.text += "\n";
      block.pieces.push({ start: block.text.length, end: block.text.length + b - a, source: a });
      block.text += source.slice(a, b).replace(/\r/g, " ");
    }
    if (spans.length) blocks.push(block);
  }

  if (!code) {
    // Blank out fenced code, keeping every offset the same, then split at blank lines.
    const prose = source.replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1[^\n]*$/gm, (m) => m.replace(/[^\n]/g, " "));
    for (const m of prose.matchAll(/\S[^\n]*(?:\n[^\S\n]*\S[^\n]*)*/g)) addBlock([[m.index, m.index + m[0].length]]);
  } else {
    let spans = [];
    let lastEnd = -1;
    for (const m of source.matchAll(code.find)) {
      if (!code.comment.test(m[0])) continue;
      const before = source.slice(source.lastIndexOf("\n", m.index - 1) + 1, m.index);
      if (/^("""|''')/.test(m[0]) && !/^\s*[rRuU]?$/.test(before)) continue; // a string value, not a docstring
      // Line comments directly under each other are one passage.
      if (lastEnd < 0 || !/^[^\S\n]*\n[^\S\n]*$/.test(source.slice(lastEnd, m.index))) {
        addBlock(spans);
        spans = [];
      }
      let at = m.index;
      for (const line of m[0].split("\n")) {
        const skip = line.match(code.open)[0].length;
        const length = line.slice(skip).replace(code.close, "").length;
        if (length) spans.push([at + skip, at + skip + length]);
        else {
          addBlock(spans); // an empty comment line separates paragraphs
          spans = [];
        }
        at += line.length + 1;
      }
      lastEnd = m.index + m[0].length;
    }
    addBlock(spans);
  }

  return {
    name,
    isCode: Boolean(code),
    blocks,
    ranges,
    scrollTo,
    container: document.querySelector(".react-code-file-contents"),
    stillOpen: () => Boolean(raw) || viewer()?.value === source,
  };
};
