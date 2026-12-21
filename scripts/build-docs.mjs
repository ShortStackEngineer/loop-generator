#!/usr/bin/env node
// Build site/docs/*.html from canonical Markdown sources in docs/.
// Usage:
//   node scripts/build-docs.mjs          # generate site/docs/*.html and sync assets
//   node scripts/build-docs.mjs --check  # fail if any generated file or Markdown anchor is out of date

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REPO_URL = "https://github.com/ShortStackEngineer/loop-generator";
const PAGES_BASE = "https://shortstackengineer.github.io/loop-generator/";

/**
 * Canonical docs published from docs/*.md -> site/docs/*.html.
 * Edit the Markdown files in docs/, then run `npm run docs:build`.
 */
export const PAGES = [
  {
    source: "docs/getting-started.md",
    output: "site/docs/getting-started.html",
    nav: "getting-started",
    description: "Install loop-generator, run the offline retry demo, and write your first .loop.yaml spec.",
  },
  {
    source: "docs/drivers.md",
    output: "site/docs/drivers.html",
    nav: "drivers",
    description: "Configure built-in coding agent drivers — Claude, Codex, Grok, GitHub Copilot, Cursor, Antigravity, ACP, OpenCode local models, and mock.",
  },
  {
    source: "docs/lint-and-trust.md",
    output: "site/docs/trust.html",
    nav: "trust",
    description: "How loop-generator proves a green run was earned: control profiles, protected tests and specs, testing checks first, challenging passing runs, lint rules, and spend limits.",
  },
  {
    source: "docs/authoring-loops.md",
    output: "site/docs/authoring.html",
    nav: "authoring",
    description: "How to author a .loop.yaml spec that is runnable and trustworthy — checks that test the requirement and start RED before any agent runs.",
  },
  {
    source: "docs/debugging-loops.md",
    output: "site/docs/debugging.html",
    nav: "debugging",
    description: "Diagnose a failed, stuck, challenged, or suspiciously green loop run by its outcome — and reproduce the root cause without re-spending agent budget.",
  },
  {
    source: "docs/observing-runs.md",
    output: "site/docs/observing.html",
    nav: "observing",
    description: "Record a loop run's three layers of evidence — outcome, per-turn diffs, and a step-by-step tool log — to JSONL traces, OTLP spans, or custom observers.",
  },
  {
    source: "docs/ROADMAP.md",
    output: "site/docs/roadmap.html",
    nav: "roadmap",
    description: "Where loop-generator is headed: protecting verifiable outcomes first, then feedback quality, usability, and ecosystem.",
  },
  {
    source: "docs/delegation.md",
    output: "site/docs/delegation.html",
    nav: "trust",
    description: "Choose how much control to give an agent (explore, supervised, autonomous), verify readiness up front, bound retries and spend, and review diffs before merging.",
  },
  {
    source: "docs/check-validation.md",
    output: "site/docs/check-validation.html",
    nav: "trust",
    description: "Test your checks first against a known-good example and broken examples before spending a single agent turn.",
  },
  {
    source: "docs/check-validation-integration.md",
    output: "site/docs/check-validation-integration.html",
    nav: "trust",
    description: "Test your checks automatically inside a .loop.yaml run before confirming the red baseline or invoking an agent.",
  },
  {
    source: "docs/adversarial-falsification.md",
    output: "site/docs/adversarial-falsification.html",
    nav: "trust",
    description: "Challenge a passing run with a second agent to find reproducible bugs your tests missed — prose opinions never count.",
  },
  {
    source: "docs/promote.md",
    output: "site/docs/promote.html",
    nav: "trust",
    description: "Save failing test cases caught by a challenger agent as permanent, protected regression checks with loopgen promote.",
  },
  {
    source: "docs/blog-agentic-loops-so-what.md",
    output: "site/docs/essays-so-what.html",
    nav: null,
    description: "Where coding-agent loops actually save an engineer time, where they waste it, and why independent verification is the real technology.",
  },
  {
    source: "docs/blog-agentic-loops-so-what-leaders.md",
    output: "site/docs/essays-leaders.html",
    nav: null,
    description: "How engineering leaders can turn agent loops from a party trick into an auditable, budgeted team capability.",
  },
];

const SYNCED_ASSETS = [
  { from: "docs/assets/retry-demo.gif", to: "site/assets/retry-demo.gif" },
];

const EXTRA_MARKDOWN_FILES = ["README.md", "CONTRIBUTING.md", "examples/README.md"];

const NAV_ITEMS = [
  { id: "getting-started", label: "Getting started", href: "getting-started.html" },
  { id: "drivers", label: "Drivers", href: "drivers.html" },
  { id: "trust", label: "Trust", href: "trust.html" },
  { id: "authoring", label: "Authoring", href: "authoring.html" },
  { id: "debugging", label: "Debugging", href: "debugging.html" },
  { id: "observing", label: "Observing", href: "observing.html" },
  { id: "workshop", label: "Workshop", href: "../course/" },
  { id: "roadmap", label: "Roadmap", href: "roadmap.html" },
];

const SOURCE_TO_OUTPUT = new Map(
  PAGES.map((p) => [path.posix.normalize(p.source), path.posix.basename(p.output)])
);

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Matches GitHub's heading anchor generation (github-slugger):
 * strips inline Markdown/HTML tags, lowercases, strips punctuation except spaces/hyphens/underscores,
 * and replaces spaces with hyphens without collapsing consecutive hyphens.
 */
export function githubSlug(rawText) {
  return rawText
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/ /g, "-");
}

function slugify(text) {
  return githubSlug(text).replace(/-+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Scan headings in a Markdown string to map GitHub heading slugs -> HTML element IDs.
 */
export function extractHeadings(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const githubSlugs = new Set();
  const slugToHtmlId = new Map();
  const ghCounts = new Map();
  const usedHtmlIds = new Set();
  let pendingId = null;
  let inCode = false;
  let inComment = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (inCode) {
      if (trimmed.startsWith("```")) inCode = false;
      continue;
    }
    if (inComment) {
      if (trimmed.includes("-->")) inComment = false;
      continue;
    }
    if (trimmed.startsWith("```")) {
      inCode = true;
      continue;
    }
    const idComment = trimmed.match(/^<!--\s*id:\s*([a-zA-Z0-9_-]+)\s*-->$/);
    if (idComment) {
      pendingId = idComment[1];
      continue;
    }
    if (trimmed.startsWith("<!--")) {
      if (!trimmed.includes("-->")) inComment = true;
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const rawText = heading[2].trim();
      const baseGh = githubSlug(rawText);
      const count = ghCounts.get(baseGh) ?? 0;
      const ghSlug = count === 0 ? baseGh : `${baseGh}-${count}`;
      ghCounts.set(baseGh, count + 1);
      githubSlugs.add(ghSlug);

      let htmlId = pendingId || (level === 2 ? slugify(rawText) : ghSlug);
      if (level >= 2) {
        if (usedHtmlIds.has(htmlId)) {
          let n = 2;
          while (usedHtmlIds.has(`${htmlId}-${n}`)) n++;
          htmlId = `${htmlId}-${n}`;
        }
        usedHtmlIds.add(htmlId);
      }
      slugToHtmlId.set(ghSlug, htmlId);
      pendingId = null;
      continue;
    }
    if (trimmed !== "") pendingId = null;
  }

  return { githubSlugs, slugToHtmlId };
}

function buildHeadingIndex(mdFiles) {
  const index = new Map();
  for (const file of mdFiles) {
    if (existsSync(file)) {
      index.set(path.posix.normalize(file), extractHeadings(readFileSync(file, "utf8")));
    }
  }
  return index;
}

function rewriteHref(href, sourceFile, headingIndex) {
  if (!href || href.startsWith("mailto:")) return href;

  if (href.startsWith("#")) {
    const frag = href.slice(1);
    const meta = headingIndex?.get(path.posix.normalize(sourceFile));
    const mapped = meta?.slugToHtmlId.get(frag);
    return "#" + (mapped ?? frag);
  }

  if (href.startsWith(PAGES_BASE + "course/")) {
    return "../course/" + href.slice((PAGES_BASE + "course/").length);
  }
  if (href.startsWith(PAGES_BASE + "docs/")) {
    return href.slice((PAGES_BASE + "docs/").length);
  }
  if (href === PAGES_BASE || href === PAGES_BASE.slice(0, -1)) {
    return "../index.html";
  }
  if (/^https?:\/\//.test(href)) return href;

  const [rawTarget, hash] = href.split("#");
  const sourceDir = path.posix.dirname(sourceFile);
  const resolved = path.posix.normalize(path.posix.join(sourceDir, rawTarget));

  if (SOURCE_TO_OUTPUT.has(resolved)) {
    let outHash = hash;
    if (hash) {
      const meta = headingIndex?.get(resolved);
      outHash = meta?.slugToHtmlId.get(hash) ?? hash;
    }
    return SOURCE_TO_OUTPUT.get(resolved) + (outHash ? "#" + outHash : "");
  }

  const suffix = hash ? "#" + hash : "";

  if (resolved.startsWith("site/examples/")) {
    return "../" + resolved.slice("site/".length) + suffix;
  }

  if (resolved.startsWith("docs/assets/")) {
    return "../assets/" + path.posix.basename(resolved) + suffix;
  }

  // Repo link outside published docs -> GitHub blob/tree URL
  const fsTarget = resolved.replace(/\/$/, "");
  const isDir =
    rawTarget.endsWith("/") ||
    (existsSync(fsTarget) && statSync(fsTarget).isDirectory());
  const kind = isDir ? "tree" : "blob";
  return `${REPO_URL}/${kind}/master/${fsTarget}${suffix}`;
}

function renderInline(raw, sourceFile, headingIndex) {
  // 1. Protect inline code spans first so punctuation inside code isn't formatted.
  const codeSpans = [];
  let text = raw.replace(/`([^`]+)`/g, (_, code) => {
    const token = `\x00CODE${codeSpans.length}\x00`;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return token;
  });

  // 2. Escape remaining HTML except whitelisted pill spans or <br>
  const safeHtml = [];
  text = text.replace(/<span class="pill (green|amber|red)">([^<]+)<\/span>|<br\s*\/?>/g, (m) => {
    const token = `\x00HTML${safeHtml.length}\x00`;
    safeHtml.push(m);
    return token;
  });

  text = escapeHtml(text);

  // 3. Images: ![alt](src)
  text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
    const outSrc = rewriteHref(src, sourceFile, headingIndex);
    return `<img src="${escapeHtml(outSrc)}" alt="${alt}">`;
  });

  // 4. Links: [label](href)
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const outHref = rewriteHref(href, sourceFile, headingIndex);
    return `<a href="${escapeHtml(outHref)}">${label}</a>`;
  });

  // 5. Autolinks: <https://...> (escaped as &lt;https://...&gt;)
  text = text.replace(/&lt;(https?:\/\/[^&]+)&gt;/g, (_, url) => {
    return `<a href="${url}">${url}</a>`;
  });

  // 6. Bold & italic (avoid matching snake_case identifiers)
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1<em>$2</em>");

  // 7. Restore protected tokens
  text = text.replace(/\x00HTML(\d+)\x00/g, (_, idx) => safeHtml[Number(idx)]);
  text = text.replace(/\x00CODE(\d+)\x00/g, (_, idx) => codeSpans[Number(idx)]);

  return text;
}

function highlightCode(code, lang) {
  const escaped = escapeHtml(code);
  if (lang === "yaml" || lang === "yml") {
    return escaped
      .split("\n")
      .map((line) => {
        if (/^\s*#/.test(line)) return `<span class="c">${line}</span>`;
        return line
          .replace(/^(\s*-?\s*)([a-zA-Z0-9_-]+:)/, '$1<span class="k">$2</span>')
          .replace(/(\s+#.*)$/, '<span class="c">$1</span>');
      })
      .join("\n");
  }
  if (lang === "bash" || lang === "sh" || lang === "shell") {
    return escaped
      .split("\n")
      .map((line) => {
        if (/^\s*#/.test(line)) return `<span class="c">${line}</span>`;
        return line.replace(/(\s+#.*)$/, '<span class="c">$1</span>');
      })
      .join("\n");
  }
  return escaped;
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "`") inCode = !inCode;
    if (ch === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function parseList(lines, startIndex, sourceFile, headingIndex) {
  const firstMatch = lines[startIndex].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
  const baseIndent = firstMatch[1].length;
  const ordered = /^\d+\./.test(firstMatch[2]);
  const tag = ordered ? "ol" : "ul";
  const items = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (!m || m[1].length !== baseIndent || /^\d+\./.test(m[2]) !== ordered) {
      break;
    }
    const contentParts = [m[3]];
    const subBlocks = [];
    i++;

    while (i < lines.length) {
      const next = lines[i];
      if (next.trim() === "") {
        // Peek ahead: if the next non-blank line is indented deeper than baseIndent, stay inside this <li>.
        let j = i + 1;
        while (j < lines.length && lines[j].trim() === "") j++;
        if (j < lines.length && lines[j].match(/^(\s*)/)[1].length > baseIndent) {
          i++;
          continue;
        }
        break;
      }
      const nextIndent = next.match(/^(\s*)/)[1].length;
      const nextList = next.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);

      // Decreasing indentation always terminates the current (nested) list.
      if (nextIndent < baseIndent) break;
      // Same-indent list marker starts the next sibling item (or terminates if list kind changed).
      if (nextList && nextIndent === baseIndent) break;
      if (nextIndent === baseIndent && !nextList) {
        if (/^(#{1,4}\s|```|>|\||---|<!--)/.test(next.trim())) break;
        if (baseIndent === 0) break;
      }
      if (nextList && nextIndent > baseIndent) {
        const sub = parseList(lines, i, sourceFile, headingIndex);
        subBlocks.push(sub.html);
        i = sub.nextIndex;
        continue;
      }
      if (next.trim().startsWith("```")) {
        const fenceIndent = next.match(/^(\s*)/)[1].length;
        const lang = next.trim().slice(3).trim();
        i++;
        const codeLines = [];
        const stripRe = new RegExp(`^ {0,${fenceIndent}}`);
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i].replace(stripRe, ""));
          i++;
        }
        if (i < lines.length) i++;
        subBlocks.push(`<pre><code>${highlightCode(codeLines.join("\n"), lang)}</code></pre>`);
        continue;
      }
      contentParts.push(next.trim());
      i++;
    }

    const innerText = renderInline(contentParts.join(" "), sourceFile, headingIndex);
    const subHtml = subBlocks.length ? "\n" + subBlocks.join("\n") : "";
    items.push(`<li>${innerText}${subHtml}</li>`);
  }

  return { html: `<${tag}>\n${items.join("\n")}\n</${tag}>`, nextIndex: i };
}

export function renderMarkdown(md, sourceFile, headingIndex) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  const toc = [];
  let title = "";
  let seenH1 = false;
  let pendingLead = false;
  let pendingId = null;
  const usedIds = new Set();

  let i = 0;
  while (i < lines.length) {
    const prevI = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === "") {
      i++;
      continue;
    }

    // Optional explicit anchor comment: <!-- id: my-anchor -->
    const idComment = trimmed.match(/^<!--\s*id:\s*([a-zA-Z0-9_-]+)\s*-->$/);
    if (idComment) {
      pendingId = idComment[1];
      i++;
      continue;
    }

    // Skip single-line and multiline HTML comments
    if (trimmed.startsWith("<!--")) {
      while (i < lines.length && !lines[i].includes("-->")) {
        i++;
      }
      if (i < lines.length) i++;
      continue;
    }

    // Horizontal rule
    if (/^-{3,}$/.test(trimmed)) {
      blocks.push("<hr>");
      pendingLead = false;
      i++;
      continue;
    }

    // Headings
    const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const rawText = heading[2].trim();
      const rendered = renderInline(rawText, sourceFile, headingIndex);
      if (level === 1 && !seenH1) {
        title = rawText.replace(/`([^`]+)`/g, "$1").replace(/<[^>]+>/g, "");
        blocks.push(`<h1>${rendered}</h1>`);
        seenH1 = true;
        pendingLead = true;
      } else if (level === 2) {
        let id = pendingId || slugify(rawText);
        if (usedIds.has(id)) {
          let n = 2;
          while (usedIds.has(`${id}-${n}`)) n++;
          id = `${id}-${n}`;
        }
        usedIds.add(id);
        toc.push({ id, label: rawText.replace(/`([^`]+)`/g, "$1").replace(/<[^>]+>/g, "") });
        blocks.push(`<h2 id="${id}">${rendered}</h2>`);
        pendingLead = false;
      } else {
        let id = pendingId || githubSlug(rawText);
        if (usedIds.has(id)) {
          let n = 2;
          while (usedIds.has(`${id}-${n}`)) n++;
          id = `${id}-${n}`;
        }
        usedIds.add(id);
        blocks.push(`<h${level} id="${id}">${rendered}</h${level}>`);
        pendingLead = false;
      }
      pendingId = null;
      i++;
      continue;
    }

    pendingId = null;

    // Fenced code blocks
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      i++;
      const codeLines = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(`<pre><code>${highlightCode(codeLines.join("\n"), lang)}</code></pre>`);
      pendingLead = false;
      continue;
    }

    // Blockquotes & GitHub-style callouts (> [!NOTE], > [!TIP], > [!WARNING], > [!IMPORTANT], > [!CAUTION])
    if (trimmed.startsWith(">")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const alertMatch = quoteLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
      if (alertMatch) {
        const kind = alertMatch[1].toUpperCase();
        const cls =
          kind === "CAUTION"
            ? "callout danger"
            : kind === "WARNING" || kind === "IMPORTANT"
              ? "callout warn"
              : "callout";
        const bodyLines = [];
        if (alertMatch[2]) bodyLines.push(alertMatch[2]);
        bodyLines.push(...quoteLines.slice(1));
        const paras = bodyLines
          .join("\n")
          .split(/\n{2,}/)
          .map((p) => p.replace(/\n/g, " ").trim())
          .filter(Boolean);
        const inner =
          paras.length === 1
            ? renderInline(paras[0], sourceFile, headingIndex)
            : paras.map((p) => `<p>${renderInline(p, sourceFile, headingIndex)}</p>`).join("\n");
        blocks.push(`<div class="${cls}">${inner}</div>`);
      } else {
        const paras = quoteLines
          .join("\n")
          .split(/\n{2,}/)
          .map((p) => p.replace(/\n/g, " ").trim())
          .filter(Boolean);
        const inner = paras.map((p) => `<p>${renderInline(p, sourceFile, headingIndex)}</p>`).join("\n");
        blocks.push(`<blockquote>\n${inner}\n</blockquote>`);
      }
      pendingLead = false;
      continue;
    }

    // Tables
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h, sourceFile, headingIndex)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>\n${rows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, sourceFile, headingIndex)}</td>`).join("")}</tr>`)
        .join("\n")}\n</tbody>`;
      blocks.push(`<table>\n${thead}\n${tbody}\n</table>`);
      pendingLead = false;
      continue;
    }

    // Lists
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const list = parseList(lines, i, sourceFile, headingIndex);
      blocks.push(list.html);
      i = list.nextIndex;
      pendingLead = false;
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,4}\s|```|>|---|<!--|\s*([-*]|\d+\.)\s+)/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      const cls = pendingLead ? ' class="lead"' : "";
      blocks.push(`<p${cls}>${renderInline(paraLines.join(" "), sourceFile, headingIndex)}</p>`);
      pendingLead = false;
    }

    // Structural guarantee against infinite loops on unexpected tokens.
    if (i === prevI) i++;
  }

  return { title, toc, html: blocks.join("\n\n") };
}

/**
 * Validate that every internal Markdown link & #fragment in repo docs resolves
 * to a real file and GitHub-compatible heading slug.
 */
export function validateMarkdownFragments(mdFiles, headingIndex) {
  const problems = [];
  for (const file of mdFiles) {
    if (!existsSync(file)) continue;
    const raw = readFileSync(file, "utf8");
    // Strip fenced code blocks and inline code so example syntax isn't checked as links
    const stripped = raw
      .replace(/^```[\s\S]*?^```/gm, "")
      .replace(/`[^`]+`/g, "");
    for (const m of stripped.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const href = m[1];
      if (!href || href.startsWith("http") || href.startsWith("mailto:")) continue;
      const [rawTarget, hash] = href.split("#");
      const targetFile = rawTarget
        ? path.posix.normalize(path.posix.join(path.posix.dirname(file), rawTarget))
        : path.posix.normalize(file);
      if (!existsSync(targetFile)) {
        problems.push(`${file} -> ${href} (missing target ${targetFile})`);
        continue;
      }
      if (hash && targetFile.endsWith(".md")) {
        let meta = headingIndex.get(targetFile);
        if (!meta) {
          meta = extractHeadings(readFileSync(targetFile, "utf8"));
          headingIndex.set(targetFile, meta);
        }
        if (!meta.githubSlugs.has(hash)) {
          problems.push(`${file} -> ${href} (fragment #${hash} does not match any GitHub heading slug in ${targetFile})`);
        }
      }
    }
  }
  return problems;
}

function renderPage(page, headingIndex) {
  const md = readFileSync(page.source, "utf8");
  const { title, toc, html } = renderMarkdown(md, page.source, headingIndex);

  const navHtml = NAV_ITEMS.map((item) => {
    const active = item.id === page.nav ? ' class="active"' : "";
    return `      <a${active} href="${item.href}">${item.label}</a>`;
  }).join("\n");

  const tocHtml = toc
    .map((entry) => `    <a href="#${entry.id}">${escapeHtml(entry.label)}</a>`)
    .join("\n");

  return `<!DOCTYPE html>
<!-- Generated from ${page.source} by scripts/build-docs.mjs — edit the Markdown source, not this file. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — loop-generator</title>
<meta name="description" content="${escapeHtml(page.description)}">
<link rel="stylesheet" href="../assets/style.css">
</head>
<body>

<header class="site-header">
  <div class="inner">
    <a class="brand" href="../index.html"><span class="loopmark"></span>loop-generator</a>
    <nav class="site-nav">
${navHtml}
      <a class="gh" href="${REPO_URL}">GitHub →</a>
    </nav>
  </div>
</header>

<div class="wrap docs-body">
  <aside class="docs-toc">
    <div class="toc-title">On this page</div>
${tocHtml}
  </aside>

  <main class="docs-content">
${html}
  </main>
</div>

<footer class="site-footer">
  <div class="inner">
    <span>loop-generator — a definition-of-done engine for coding agents.</span>
    <span>
      <a href="../index.html">Home</a> ·
      <a href="getting-started.html">Getting started</a> ·
      <a href="trust.html">Trust</a> ·
      <a href="../course/">Workshop</a> ·
      <a href="roadmap.html">Roadmap</a> ·
      <a href="${REPO_URL}">GitHub</a>
    </span>
  </div>
</footer>

</body>
</html>
`;
}

function main() {
  const check = process.argv.includes("--check");
  const allMdFiles = [...PAGES.map((p) => p.source), ...EXTRA_MARKDOWN_FILES];
  const headingIndex = buildHeadingIndex(allMdFiles);
  const stale = [];

  for (const page of PAGES) {
    const rendered = renderPage(page, headingIndex);
    if (check) {
      const current = existsSync(page.output) ? readFileSync(page.output, "utf8") : null;
      if (current !== rendered) stale.push(page.output);
    } else {
      mkdirSync(path.dirname(page.output), { recursive: true });
      writeFileSync(page.output, rendered);
    }
  }

  for (const asset of SYNCED_ASSETS) {
    const srcBuf = readFileSync(asset.from);
    if (check) {
      const dstBuf = existsSync(asset.to) ? readFileSync(asset.to) : null;
      if (!dstBuf || !srcBuf.equals(dstBuf)) stale.push(asset.to);
    } else {
      mkdirSync(path.dirname(asset.to), { recursive: true });
      writeFileSync(asset.to, srcBuf);
    }
  }

  const fragmentProblems = validateMarkdownFragments(allMdFiles, headingIndex);

  if (check) {
    let failed = false;
    if (stale.length > 0) {
      console.error("Generated site docs are out of date. Run `npm run docs:build`:\n  " + stale.join("\n  "));
      failed = true;
    }
    if (fragmentProblems.length > 0) {
      console.error("Broken Markdown links or GitHub heading fragments:\n  " + fragmentProblems.join("\n  "));
      failed = true;
    }
    if (failed) process.exit(1);
    console.log(`Verified ${PAGES.length} generated doc pages, ${SYNCED_ASSETS.length} synced asset(s), and GitHub heading fragments.`);
  } else {
    console.log(`Built ${PAGES.length} doc pages into site/docs/ and synced ${SYNCED_ASSETS.length} asset(s).`);
    if (fragmentProblems.length > 0) {
      console.error("Warning — broken Markdown links or GitHub heading fragments:\n  " + fragmentProblems.join("\n  "));
      process.exit(1);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
