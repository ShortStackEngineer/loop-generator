export interface DocPage {
  source: string;
  output: string;
  nav: string | null;
  description: string;
}

export interface HeadingMeta {
  githubSlugs: Set<string>;
  slugToHtmlId: Map<string, string>;
}

export interface RenderedMarkdown {
  title: string;
  toc: Array<{ id: string; label: string }>;
  html: string;
}

export const PAGES: DocPage[];
export function githubSlug(rawText: string): string;
export function extractHeadings(md: string): HeadingMeta;
export function renderMarkdown(
  md: string,
  sourceFile: string,
  headingIndex?: Map<string, HeadingMeta>,
): RenderedMarkdown;
export function validateMarkdownFragments(
  mdFiles: string[],
  headingIndex: Map<string, HeadingMeta>,
): string[];
