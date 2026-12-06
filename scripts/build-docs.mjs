#!/usr/bin/env node
/**
 * Render docs/content.mdx into docs/index.html.
 *
 * The docs page is a static GitHub Pages site, so this build step compiles the
 * small MDX subset used by media cat into plain HTML. It supports Markdown
 * (headings, paragraphs, lists, tables, code, quotes), inline formatting, and
 * the <Cards> / <Card> / <Callout> components used in the docs.
 *
 *   node scripts/build-docs.mjs
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT = path.join(ROOT, "docs", "content.mdx");
const OUTPUT = path.join(ROOT, "docs", "index.html");
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

const VERSION = pkg.version;
const NODE = (pkg.engines?.node || ">=18.17").replace(/^[>=^~\s]+/, "");
const ASSET = `${VERSION}-${createHash("sha1")
  .update(
    ["assets/styles.css", "assets/docs.css", "assets/app.js", "assets/docs.js"]
      .map((file) => readFileSync(path.join(ROOT, file)))
      .join("\n"),
  )
  .digest("hex")
  .slice(0, 8)}`;

let codeId = 0;
let blockId = 0;
let navGroups = [];
let activeGroup = null;
const usedIds = new Set();

/* ------------------------------------------------------------------ text --- */

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plainText(value) {
  return String(value)
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function slugify(value) {
  return (
    plainText(value)
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

function uniqueId(id) {
  let next = id;
  let index = 2;
  while (usedIds.has(next)) {
    next = `${id}-${index}`;
    index += 1;
  }
  usedIds.add(next);
  return next;
}

function inline(value) {
  let text = escapeHtml(value);
  const code = [];
  text = text.replace(/`([^`]+)`/g, (_, body) => {
    code.push(`<code>${body}</code>`);
    return `\u0000C${code.length - 1}\u0000`;
  });

  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
    return `<img src="${src}" alt="${alt}" loading="lazy">`;
  });
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const external = /^https?:\/\//i.test(href);
    const attrs = external ? ' target="_blank" rel="noreferrer"' : "";
    return `<a href="${href}"${attrs}>${label}</a>`;
  });

  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^_])_([^_]+)_/g, "$1<em>$2</em>");

  return text.replace(/\u0000C(\d+)\u0000/g, (_, index) => code[Number(index)]);
}

/* --------------------------------------------------------------- highlight --- */

function highlight(code, lang) {
  const escaped = escapeHtml(code);
  const language = String(lang || "").toLowerCase();

  if (["bash", "sh", "shell", "zsh", "console"].includes(language)) {
    return escaped
      .split("\n")
      .map((line) => {
        if (/^\s*#/.test(line))
          return `<span class="tok-comment">${line}</span>`;
        let out = line;
        out = out.replace(
          /(&quot;.*?&quot;|&#39;.*?&#39;)/g,
          '<span class="tok-string">$1</span>',
        );
        out = out.replace(
          /(^|\s)(--?[A-Za-z][\w-]*)/g,
          '$1<span class="tok-flag">$2</span>',
        );
        out = out.replace(/^(\$)(\s)/, '<span class="tok-prompt">$1</span>$2');
        return out;
      })
      .join("\n");
  }

  if (language === "json") {
    let out = escaped;
    out = out.replace(
      /(&quot;[^&]*?&quot;)(\s*:)/g,
      '<span class="tok-key">$1</span>$2',
    );
    out = out.replace(
      /:\s*(&quot;.*?&quot;)/g,
      ': <span class="tok-string">$1</span>',
    );
    out = out.replace(
      /\b(true|false|null)\b/g,
      '<span class="tok-lit">$1</span>',
    );
    return out;
  }

  return escaped;
}

function codeBlock(code, lang) {
  const id = `doc-code-${(codeId += 1)}`;
  const label = lang || "text";
  return [
    '<div class="doc-code">',
    `<div class="doc-code-bar"><span class="doc-code-lang">${escapeHtml(label)}</span>`,
    `<button class="code-copy" type="button" data-copy="#${id}" aria-label="Copy code"><span>Copy</span></button></div>`,
    `<pre><code id="${id}">${highlight(code, label)}</code></pre>`,
    "</div>",
  ].join("");
}

/* -------------------------------------------------------------- components --- */

function parseAttrs(input) {
  const attrs = {};
  const re = /([A-Za-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(input))) {
    attrs[match[1]] = match[2] ?? match[3] ?? "";
  }
  return attrs;
}

function expandComponents(source) {
  const blocks = [];
  const store = (html) => {
    const index = blocks.push(html) - 1;
    return `\n\n@@BLOCK${index}@@\n\n`;
  };

  source = source.replace(/<Cards>([\s\S]*?)<\/Cards>/g, (_, inner) => {
    const cards = [];
    inner.replace(/<Card\b([^>]*)>([\s\S]*?)<\/Card>/g, (_, rawAttrs, body) => {
      const attrs = parseAttrs(rawAttrs);
      const href = attrs.href || "#";
      const external = /^https?:\/\//i.test(href);
      const target = external ? ' target="_blank" rel="noreferrer"' : "";
      const tag = attrs.tag
        ? `<span class="doc-card-tag">${inline(attrs.tag)}</span>`
        : "";
      const title = attrs.title
        ? `<span class="doc-card-title">${inline(attrs.title)}</span>`
        : "";
      let description = renderMarkdown(body.trim());
      description = description.replace(/^<p>([\s\S]*)<\/p>$/, "$1");
      cards.push(
        `<a class="doc-card" href="${escapeHtml(href)}"${target}>${tag}${title}` +
          `<span class="doc-card-body">${description}</span></a>`,
      );
    });
    return store(`<div class="doc-cards">${cards.join("")}</div>`);
  });

  source = source.replace(
    /<Callout\b([^>]*)>([\s\S]*?)<\/Callout>/g,
    (_, rawAttrs, body) => {
      const attrs = parseAttrs(rawAttrs);
      const tone = ["tip", "warn", "note"].includes(attrs.tone)
        ? attrs.tone
        : "note";
      const title = attrs.title
        ? `<p class="doc-callout-title">${inline(attrs.title)}</p>`
        : "";
      return store(
        `<div class="doc-callout doc-callout--${tone}">${title}${renderMarkdown(body.trim())}</div>`,
      );
    },
  );

  return { source, blocks };
}

/* --------------------------------------------------------------- markdown --- */

function tableCells(line) {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function renderTable(rows) {
  if (rows.length < 2) return "";
  const header = tableCells(rows[0]);
  const aligns = tableCells(rows[1]).map((cell) => {
    if (/^:-+:$/.test(cell)) return "center";
    if (/-+:$/.test(cell)) return "right";
    return "left";
  });
  const body = rows.slice(2).map(tableCells);

  const head = header
    .map(
      (cell, index) =>
        `<th style="text-align:${aligns[index] || "left"}">${inline(cell)}</th>`,
    )
    .join("");
  const rowsHtml = body
    .map(
      (cells) =>
        `<tr>${cells
          .map(
            (cell, index) =>
              `<td style="text-align:${aligns[index] || "left"}">${inline(cell)}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("");

  return `<div class="doc-table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function renderMarkdown(source, options = {}) {
  const collectNav = Boolean(options.collectNav);
  const { source: expanded, blocks } = expandComponents(source);
  const lines = expanded.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let paragraph = [];
  let list = null;
  let index = 0;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((item) => `<li>${inline(item)}</li>`).join("");
    out.push(`<${list.type}>${items}</${list.type}>`);
    list = null;
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
  };

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    const block = /^@@BLOCK(\d+)@@$/.exec(trimmed);
    if (block) {
      flushAll();
      out.push(blocks[Number(block[1])] || "");
      index += 1;
      continue;
    }

    if (collectNav) {
      const group = /^<!--\s*group:\s*(.+?)\s*-->$/.exec(trimmed);
      if (group) {
        activeGroup = { label: group[1], items: [] };
        navGroups.push(activeGroup);
        index += 1;
        continue;
      }
    }

    if (!trimmed) {
      flushAll();
      index += 1;
      continue;
    }

    if (/^```/.test(trimmed)) {
      flushAll();
      const lang = trimmed.slice(3).trim().split(/\s+/)[0] || "";
      const code = [];
      index += 1;
      while (index < lines.length && !/^```/.test(lines[index].trim())) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      out.push(codeBlock(code.join("\n"), lang));
      continue;
    }

    const heading = /^(#{2,4})\s+(.+?)\s*$/.exec(trimmed);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      let text = heading[2];
      let explicit = null;
      const idMatch = /\s*\{#([A-Za-z0-9_-]+)\}\s*$/.exec(text);
      if (idMatch) {
        explicit = idMatch[1];
        text = text.slice(0, idMatch.index).trim();
      }
      const id = uniqueId(explicit || slugify(text));
      const anchor = `<a class="doc-anchor" href="#${id}" aria-label="Link to ${escapeHtml(plainText(text))}">#</a>`;
      out.push(`<h${level} id="${id}">${inline(text)}${anchor}</h${level}>`);
      if (collectNav && level === 2) {
        if (!activeGroup) {
          activeGroup = { label: "On this page", items: [] };
          navGroups.push(activeGroup);
        }
        activeGroup.items.push({ id, label: plainText(text) });
      }
      index += 1;
      continue;
    }

    if (/^(---|\*\*\*|___)\s*$/.test(trimmed)) {
      flushAll();
      out.push("<hr>");
      index += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      flushAll();
      const quote = [];
      while (index < lines.length && /^>\s?/.test(lines[index].trim())) {
        quote.push(lines[index].trim().replace(/^>\s?/, ""));
        index += 1;
      }
      out.push(`<blockquote>${renderMarkdown(quote.join("\n"))}</blockquote>`);
      continue;
    }

    if (/^\|.*\|\s*$/.test(trimmed)) {
      flushAll();
      const rows = [];
      while (index < lines.length && /^\|.*\|\s*$/.test(lines[index].trim())) {
        rows.push(lines[index].trim());
        index += 1;
      }
      out.push(renderTable(rows));
      continue;
    }

    const item = /^([-*]|\d+\.)\s+(.+)$/.exec(trimmed);
    if (item) {
      flushParagraph();
      const type = /\d+\./.test(item[1]) ? "ol" : "ul";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push(item[2]);
      index += 1;
      continue;
    }

    flushList();
    paragraph.push(trimmed);
    index += 1;
  }

  flushAll();
  return out.join("\n");
}

/* ------------------------------------------------------------------ shell --- */

function splitFrontmatter(source) {
  if (!source.startsWith("---")) return { data: {}, body: source };
  const end = source.indexOf("\n---", 3);
  if (end === -1) return { data: {}, body: source };
  const raw = source.slice(3, end).trim();
  const data = {};
  for (const line of raw.split("\n")) {
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line.trim());
    if (match) data[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return { data, body: source.slice(end + 4).replace(/^\n+/, "") };
}

function brand() {
  return `<span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M5.6 13.6 4.5 5.2l7.6 4.2Z" fill="currentColor"/><path d="M26.4 13.6 27.5 5.2l-7.6 4.2Z" fill="currentColor"/><path d="M16 9.9c-6.2 0-11 4.3-11 9.9 0 5.4 4.8 7.8 11 7.8s11-2.4 11-7.8c0-5.6-4.8-9.9-11-9.9Z" stroke="currentColor" stroke-width="2.1"/><path d="M14.1 15.4v6.4l5.4-3.2-5.4-3.2Z" fill="currentColor"/></svg></span><span class="brand-word">media<em>cat</em></span>`;
}

function navHtml() {
  return navGroups
    .map(
      (group) => `<div class="docs-toc-group" data-toc-group>
        <p class="docs-toc-title">${escapeHtml(group.label)}</p>
        ${group.items
          .map(
            (item) =>
              `<a href="#${item.id}" data-toc-link>${escapeHtml(item.label)}</a>`,
          )
          .join("")}
      </div>`,
    )
    .join("");
}

/* ------------------------------------------------------------------- main --- */

const raw = readFileSync(CONTENT, "utf8").replace(
  /\{\{(\w+)\}\}/g,
  (_, key) => {
    if (key === "version") return VERSION;
    if (key === "node") return NODE;
    return "";
  },
);

const { data, body } = splitFrontmatter(raw);
const content = renderMarkdown(body, { collectNav: true });

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Documentation — media cat</title>
  <meta name="description" content="${escapeHtml(data.description || "Every command, format, and flag in media cat.")}">
  <meta name="theme-color" content="#0b0a0d">
  <link rel="canonical" href="https://muhammadkaifnazeer.github.io/media-cat/docs/">
  <meta property="og:title" content="media cat documentation">
  <meta property="og:description" content="${escapeHtml(data.description || "Every command, format, and flag in media cat.")}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="https://muhammadkaifnazeer.github.io/media-cat/docs/">
  <meta property="og:image" content="https://muhammadkaifnazeer.github.io/media-cat/assets/preview.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../assets/styles.css?v=${ASSET}">
  <link rel="stylesheet" href="../assets/docs.css?v=${ASSET}">
</head>
<body class="docs-page">
  <a class="skip" href="#docs-article">Skip to content</a>
  <div class="backdrop" aria-hidden="true"></div>
  <div class="doc-progress" id="doc-progress" aria-hidden="true"><span></span></div>

  <header class="nav" id="nav">
    <div class="wrap nav-inner">
      <a class="brand" href="../" aria-label="media cat home">${brand()}</a>
      <nav class="nav-links" aria-label="Primary">
        <a href="../">Home</a>
        <a href="#overview" aria-current="page">Docs</a>
        <a href="#options">Options</a>
        <a href="https://github.com/MuhammadKaifNazeer/media-cat" rel="noreferrer" target="_blank">GitHub ↗</a>
        <a href="https://www.npmjs.com/package/mediacat" rel="noreferrer" target="_blank">npm ↗</a>
      </nav>
      <a class="btn btn-small nav-cta" href="#install">Install <span aria-hidden="true">↓</span></a>
    </div>
  </header>

  <main class="docs-main wrap" id="top">
    <section class="docs-hero">
      <p class="kicker">${escapeHtml(data.eyebrow || "Documentation")}</p>
      <h1>Everything <em>media cat</em><br><span class="nowrap">can do.</span></h1>
      <p class="docs-lede">${escapeHtml(data.description || "")}</p>
      <div class="docs-hero-meta">
        <span class="docs-pill"><span class="pulse" aria-hidden="true"></span> v${VERSION}</span>
        <span class="docs-pill">Node ${NODE}+</span>
        <span class="docs-pill">1,000+ sites</span>
        <span class="docs-pill">MIT</span>
        <a class="text-link" href="#options">Jump to options <span aria-hidden="true">→</span></a>
      </div>
      <div class="install install-block docs-install">
        <div class="install-label">
          <span>Install</span>
          <a class="install-npm" href="https://www.npmjs.com/package/mediacat" rel="noreferrer" target="_blank">npm ↗ · Node ${NODE}+</a>
        </div>
        <div class="install-row">
          <code id="docs-install-command">npm i -g mediacat</code>
          <button class="copy" type="button" data-copy="#docs-install-command" aria-label="Copy install command" title="Copy install command">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" stroke="currentColor"/></svg>
            <span>Copy</span>
          </button>
        </div>
        <p class="install-foot">Then run <code>mediacat "&lt;url&gt;"</code>.</p>
      </div>
    </section>

    <div class="docs-layout">
      <aside class="docs-side" aria-label="Documentation sections">
        <div class="docs-side-inner">
          <div class="docs-side-head">
            <span>On this page</span>
            <span class="docs-side-version">v${VERSION}</span>
          </div>
          <label class="docs-search">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.4" stroke="currentColor" stroke-width="1.3"/><path d="m10.3 10.3 3 3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
            <input id="docs-filter" type="search" placeholder="Filter sections…" autocomplete="off" spellcheck="false" aria-label="Filter documentation sections">
            <kbd>/</kbd>
          </label>
          <nav class="docs-toc" id="docs-toc" aria-label="On this page">
            ${navHtml()}
          </nav>
          <div class="docs-side-foot">
            <a class="text-link" href="#top">Back to top <span aria-hidden="true">↑</span></a>
          </div>
        </div>
      </aside>

      <article class="docs-article" id="docs-article">
        ${content}
        <div class="docs-end">
          <p>That's the whole tool. No account, no background service, no mystery.</p>
          <div class="docs-end-links">
            <a class="btn btn-small" href="https://www.npmjs.com/package/mediacat" rel="noreferrer" target="_blank">Get it on npm <span aria-hidden="true">↗</span></a>
            <a class="btn btn-ghost btn-small" href="../">Back to home</a>
          </div>
        </div>
      </article>
    </div>
  </main>

  <footer class="footer docs-footer">
    <div class="wrap footer-inner">
      <div class="footer-brand">
        <a class="brand" href="../" aria-label="media cat home">${brand()}</a>
        <p>A tiny npm CLI for the internet's media.<br>Built with yt-dlp and ffmpeg.</p>
        <p class="footer-credit">Built with <span class="heart" aria-hidden="true">♥️</span> by <a href="https://muhammad.voxletstudio.com" rel="noreferrer" target="_blank">Muhammad Kaif Nazeer</a></p>
      </div>
      <div class="footer-links">
        <a href="../">Home</a>
        <a href="#top">Docs</a>
        <a href="https://www.npmjs.com/package/mediacat" rel="noreferrer" target="_blank">npm package ↗</a>
        <a href="https://github.com/MuhammadKaifNazeer/media-cat" rel="noreferrer" target="_blank">GitHub ↗</a>
      </div>
      <div class="footer-meta">
        <span>MIT licensed</span>
        <span>Latest · v${VERSION}</span>
        <span class="footer-legal">Use for media you have the right to download.</span>
      </div>
    </div>
  </footer>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <script src="../assets/app.js?v=${ASSET}" defer></script>
  <script src="../assets/docs.js?v=${ASSET}" defer></script>
</body>
</html>
`;

writeFileSync(OUTPUT, page);
console.log(
  `Built docs/index.html (${navGroups.length} nav groups, ${codeId} code blocks).`,
);
