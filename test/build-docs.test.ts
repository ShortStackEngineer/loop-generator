import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  extractHeadings,
  githubSlug,
  renderMarkdown,
  validateMarkdownFragments,
} from "../scripts/build-docs.mjs";

describe("scripts/build-docs.mjs", () => {
  it("consumes multiline and unclosed HTML comments without hanging", () => {
    const md = [
      "# Sample",
      "",
      "Lead text.",
      "",
      "<!--",
      "multiline comment line 1",
      "multiline comment line 2",
      "-->",
      "",
      "After closed comment.",
      "",
      "<!-- unclosed comment at EOF",
      "still inside comment",
    ].join("\n");

    const rendered = renderMarkdown(md, "docs/sample.md");
    expect(rendered.html).toContain("<p class=\"lead\">Lead text.</p>");
    expect(rendered.html).toContain("<p>After closed comment.</p>");
    expect(rendered.html).not.toContain("multiline comment");
    expect(rendered.html).not.toContain("unclosed comment");
  });

  it("terminates nested lists when indentation decreases so parent items remain siblings", () => {
    const md = [
      "# Steps",
      "",
      "1. First item",
      "2. Second item:",
      "   - Nested A",
      "   - Nested B",
      "3. Third item",
      "4. Fourth item",
    ].join("\n");

    const rendered = renderMarkdown(md, "docs/steps.md");
    expect(rendered.html).toBe(
      [
        "<h1>Steps</h1>",
        "",
        "<ol>",
        "<li>First item</li>",
        "<li>Second item:",
        "<ul>",
        "<li>Nested A</li>",
        "<li>Nested B</li>",
        "</ul></li>",
        "<li>Third item</li>",
        "<li>Fourth item</li>",
        "</ol>",
      ].join("\n"),
    );
  });

  it("strips the full fence indentation from code blocks nested in ordered lists", () => {
    const md = [
      "# Drivers",
      "",
      "1. Configure the driver:",
      "   ```yaml",
      "   driver:",
      "     uses: opencode",
      "   ```",
      "2. Run it:",
      "   ```bash",
      "   npm run loopgen -- run spec.loop.yaml",
      "   ```",
    ].join("\n");

    const rendered = renderMarkdown(md, "docs/drivers.md");
    expect(rendered.html).toContain('<pre><code><span class="k">driver:</span>\n  <span class="k">uses:</span> opencode</code></pre>');
    expect(rendered.html).toContain("<pre><code>npm run loopgen -- run spec.loop.yaml</code></pre>");
  });

  it("maps GitHub heading slugs in Markdown links to preserved HTML anchor IDs", () => {
    const targetMd = [
      "# Guide",
      "",
      "<!-- id: batch -->",
      "## Batch runs (punch lists)",
      "",
      "See [below](#batch-runs-punch-lists).",
    ].join("\n");

    const meta = extractHeadings(targetMd);
    expect(meta.githubSlugs.has("batch-runs-punch-lists")).toBe(true);
    expect(meta.slugToHtmlId.get("batch-runs-punch-lists")).toBe("batch");

    const index = new Map([["docs/getting-started.md", meta]]);
    const rendered = renderMarkdown(targetMd, "docs/getting-started.md", index);
    expect(rendered.html).toContain('<h2 id="batch">Batch runs (punch lists)</h2>');
    expect(rendered.html).toContain('<a href="#batch">below</a>');
  });

  it("matches GitHub heading slug rules and catches broken Markdown fragments", () => {
    expect(githubSlug("Tier 1 — near-term, high leverage")).toBe("tier-1--near-term-high-leverage");
    expect(githubSlug("Experimental: Prepare a contract (`loopgen prepare`)")).toBe(
      "experimental-prepare-a-contract-loopgen-prepare",
    );

    const dir = mkdtempSync(path.join(tmpdir(), "docs-frag-"));
    try {
      const target = path.join(dir, "guide.md");
      const caller = path.join(dir, "index.md");
      writeFileSync(target, "# Guide\n\n<!-- id: short -->\n## Long Heading Name\n");
      writeFileSync(
        caller,
        "# Index\n\n[ok](./guide.md#long-heading-name) and [broken](./guide.md#short)\n",
      );
      const problems = validateMarkdownFragments([caller, target], new Map());
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("#short");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps duplicate subheading HTML IDs in sync with the GitHub slug link mapper", () => {
    const md = [
      "# Guide",
      "",
      "## Section A",
      "### Configuration",
      "## Section B",
      "### Configuration",
      "",
      "See [second config](#configuration-1).",
    ].join("\n");

    const meta = extractHeadings(md);
    const index = new Map([["docs/guide.md", meta]]);
    const rendered = renderMarkdown(md, "docs/guide.md", index);
    expect(rendered.html).toContain('<h3 id="configuration">Configuration</h3>');
    expect(rendered.html).toContain('<h3 id="configuration-1">Configuration</h3>');
    expect(rendered.html).toContain('<a href="#configuration-1">second config</a>');
  });
});
