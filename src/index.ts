// Ngwg-files — must-load Ngwg plugin implementing two protocols via units:
//
//   ngwg-parser-v1   : ngwg-markdown-parser — markdown/frontmatter source
//                      files → SourceObject array (the page object plus one
//                      derived object per referenced local image; images are
//                      re-homed to /assets/images/<hash>-<name> and the
//                      markdown links rewritten to those absolute URLs)
//   ngwg-deployer-v1 : ngwg-ejs-deployer — page tasks whose layout has the
//                      .ejs suffix → rendered by the npm `ejs` package
//                      ngwg-template-deployer — every other page task →
//                      mustache-style rendering (see template.ts / ejs.ts)
//                      renders with the theme's i18n strings for the selected
//                      language (see resolveI18n)
//                      the EJS engine also gets a module loader rooted at the
//                      theme directory (env.theme.root), exposed to templates
//                      as `require` — that is how a theme uses the npm
//                      packages declared in its own package.json
//                      ngwg-fallback-deployer — safety net copying any task
//                      no other deployer claimed
//   ngwg-option-v1   : files-options — publishes the chunk_size (long-post
//                      segmentation target length; negative disables
//                      segmentation), segment_threshold (body length above
//                      which a post is segmented; wins over the theme's own
//                      segment_threshold) and markdown (TeX opt-in) options
//   ngwg-helper-v1   : ngwg-markdown-helper — publishes site.extra.markdown.tex
//                      so themes can load the KaTeX stylesheet only when needed
//
// Every unit is independent and declares the files/tasks it handles; the
// module itself is fully self-contained: no imports from Ngwg-core, so it
// can be distributed and installed as a standalone repository.

import * as path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, readdir, realpath } from "node:fs/promises";
import { Pool } from "./pool.ts";
import { assetDeployer } from "./assets.ts";
import { processImage, resolveImagesConfig, type ImagesConfig } from "./images.ts";
import { markdownToHtml, markdownTitle, resolveTexConfig, splitMoreMarker, texForPage, type ImagePresentation, type MarkdownExtension } from "./markdown.ts";
import { render } from "./template.ts";
import { EJS_EXTENSIONS, renderEjs } from "./ejs.ts";
import { applyBaseurlToHtml } from "./html.ts";
import { writeBytes, writeText, copyFileIfAbsent } from "./write.ts";

// --- minimal structural types (mirror of Ngwg-core protocol definitions) ---

interface PluginContext {
  rootDir: string;
  log: { info(m: string): void; warn(m: string): void; error(m: string): void; debug(m: string): void };
  yaml: { parse(text: string): any };
  /** path relative to the configured source directory (posix separators) */
  relPath(filePath: string): string;
  [k: string]: any;
}

interface SourceObject {
  path: string;
  relPath: string;
  url: string;
  kind: "post" | "page" | "asset";
  meta: Record<string, any>;
  body?: string;
  html?: string;
  excerptHtml?: string;
  raw?: Uint8Array;
  ext: string;
}

interface RenderTask {
  outPath: string;
  template?: string;
  context?: Record<string, any>;
  copy?: { content: Uint8Array };
}

// --- parser unit (ngwg-parser-v1) --------------------------------------------

const POSTS_DIR = "_posts";
const DRAFTS_DIR = "_drafts";
const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})-(.+)$/;

function validatePublishAt(value: unknown, filePath: string): void {
  const message = `${filePath}: publish_at must be a valid RFC3339 timestamp with a time zone (for example, "2030-01-02T03:04:05Z" or "2030-01-02T03:04:05+02:00")`;
  if (typeof value !== "string") throw new Error(message);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  const timestamp = Date.parse(value);
  if (!match || !Number.isFinite(timestamp)) throw new Error(message);
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const wallTime = new Date(0);
  wallTime.setUTCFullYear(year, month - 1, day);
  wallTime.setUTCHours(hour, minute, second, 0);
  if (
    wallTime.getUTCFullYear() !== year ||
    wallTime.getUTCMonth() + 1 !== month ||
    wallTime.getUTCDate() !== day ||
    hour > 23 || minute > 59 || second > 59
  ) {
    throw new Error(message);
  }
}

// --- local image collection (unified asset placement) ------------------------
//
// Local inline images and frontmatter cover/image files are extracted as
// derived SourceObjects and their references are rewritten to the same
// unified, content-addressed location /assets/images/<hash>-<name> — an
// absolute URL that works on any page depth without a <base> tag. Images
// shared by several posts hash to the same URL, so they deploy exactly once.

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".avif", ".bmp", ".ico"]);
const INLINE_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(\s+"[^"]*")?\s*\)/g;

function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

async function sourceRoot(ctx: PluginContext): Promise<{ lexical: string; real: string }> {
  const configured = typeof ctx.config?.source_dir === "string" && ctx.config.source_dir
    ? ctx.config.source_dir
    : "source";
  const lexical = path.resolve(ctx.rootDir, configured);
  const real = await realpath(lexical).catch(() => lexical);
  return { lexical, real };
}

function localImagePath(src: string): string | null {
  if (!src || /^(?:[a-z][\w+.-]*:|\/)/i.test(src)) return null;
  let p = src;
  try {
    p = decodeURIComponent(src);
  } catch {
    // keep the raw spelling when it is not valid percent-encoding
  }
  return IMAGE_EXTS.has(path.extname(p).toLowerCase()) ? p : null;
}

async function collectImages(ctx: PluginContext, filePath: string, bodies: string[], meta: Record<string, any>, config: ImagesConfig) {
  const replacements = new Map<string, string>(); // src as written -> absolute URL
  const images: SourceObject[] = [];
  const imageDimensions: Record<string, ImagePresentation> = {};
  const seen = new Map<string, string>();
  const root = await sourceRoot(ctx);
  const sources = new Set<string>();
  for (const body of bodies) {
    for (const match of body.matchAll(INLINE_IMAGE)) sources.add(match[2]);
  }
  // Front matter is not Markdown. Preserve spaces in filenames and keep URL
  // queries and SVG fragments separate from the path used for file access.
  const fields = ["cover", "image"].filter((field) => typeof meta[field] === "string");
  for (const field of fields) sources.add(meta[field]);
  for (const src of sources) {
    const pathname = src.split(/[?#]/, 1)[0];
    const suffix = src.slice(pathname.length);
    const rel = localImagePath(pathname);
    if (!rel) continue;
    const abs = path.resolve(path.dirname(filePath), rel);
    if (!isWithin(root.lexical, abs)) continue;
    const resolved = await realpath(abs).catch(() => null);
    if (!resolved || !isWithin(root.real, resolved)) continue;
    const previous = seen.get(resolved);
    if (previous) {
      replacements.set(src, previous + suffix);
      if (imageDimensions[previous]) imageDimensions[previous + suffix] = imageDimensions[previous];
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(resolved));
    } catch {
      continue; // missing or unreadable: leave the link untouched
    }
    let processed;
    try {
      processed = await processImage(bytes, config);
    } catch (error) {
      throw new Error(`${filePath}: cannot process image "${src}": ${(error as Error).message}. Check plugins.files.option.images in ngwg.yaml and the image file, then rerun ngwg build.`);
    }
    const primary = processed.primary;
    const outputBytes = primary?.bytes ?? bytes;
    const outputName = primary
      ? `${path.basename(abs, path.extname(abs))}.${primary.format}`
      : path.basename(abs);
    const hash = createHash("sha1").update(outputBytes).digest("hex").slice(0, 10);
    const url = `/assets/images/${hash}-${outputName}`;
    const publicUrl = `/assets/images/${hash}-${encodeURIComponent(outputName)}`;
    replacements.set(src, publicUrl + suffix);
    seen.set(resolved, publicUrl);
    const presentation: ImagePresentation | undefined = processed.dimensions ? { ...processed.dimensions } : undefined;
    const variantEntries: string[] = [];
    for (const variant of processed.responsive) {
      const variantHash = createHash("sha1").update(variant.bytes).digest("hex").slice(0, 10);
      const variantUrl = `/assets/images/${variantHash}-${path.basename(abs, path.extname(abs))}-${variant.width}w.${variant.format}`;
      variantEntries.push(`/assets/images/${encodeURIComponent(path.basename(variantUrl))} ${variant.width}w`);
      // The original source object remains present below. Core tracks it as
      // the dependency that reparses every owner when the real file changes.
      const variantPath = `${abs}.ngwg-${variantHash}-${variant.width}w.${variant.format}`;
      images.push({
        path: variantPath,
        relPath: ctx.relPath(variantPath),
        url: variantUrl,
        kind: "asset",
        ext: `.${variant.format}`,
        meta: { width: variant.width, height: variant.height },
        raw: variant.bytes,
      });
    }
    if (presentation) {
      if (variantEntries.length) {
        presentation.srcset = variantEntries.join(", ");
        presentation.sizes = config.sizes ?? "100vw";
      }
      imageDimensions[publicUrl] = presentation;
      if (suffix) imageDimensions[publicUrl + suffix] = presentation;
    }
    images.push({
      path: abs,
      relPath: ctx.relPath(abs),
      url,
      kind: "asset",
      ext: primary ? `.${primary.format}` : path.extname(abs).toLowerCase(),
      meta: processed.dimensions ? { ...processed.dimensions } : {},
      raw: outputBytes,
    });
  }
  for (const field of fields) {
    meta[field] = replacements.get(meta[field]) ?? meta[field];
  }
  const rewrite = (body: string): string =>
    replacements.size === 0
      ? body
      : body.replace(INLINE_IMAGE, (whole, alt: string, src: string, title?: string) =>
          replacements.has(src) ? `![${alt}](${replacements.get(src)}${title ?? ""})` : whole,
        );
  return { rewrite, images, imageDimensions };
}

export const markdownParser = {
  name: "ngwg-markdown-parser",
  version: "0.3.0",
  extensions: [".md", ".markdown"],

  async parseFile(ctx: PluginContext, filePath: string, content: Uint8Array): Promise<SourceObject | null> {
    const text = new TextDecoder().decode(content);
    const relToSource = ctx.relPath(filePath);

    // frontmatter (YAML parsing uses the parser shipped with Ngwg-core)
    let meta: Record<string, any> = {};
    let body = text;
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
    if (m) {
      try {
        meta = ctx.yaml.parse(m[1]) ?? {};
      } catch (e) {
        throw new Error(`${filePath}: invalid frontmatter — ${(e as Error).message}`);
      }
      if (typeof meta !== "object" || meta === null || Array.isArray(meta)) meta = {};
      body = text.slice(m[0].length);
    }

    const ext = path.extname(filePath).toLowerCase();
    const base = path.basename(filePath, ext);

    // Files under source/_posts/ are posts. Files under source/_drafts/ are
    // posts too, but default to draft status unless frontmatter overrides it.
    const postDir = relToSource.startsWith(`${POSTS_DIR}/`)
      ? POSTS_DIR
      : relToSource.startsWith(`${DRAFTS_DIR}/`)
        ? DRAFTS_DIR
        : null;
    const isPost = postDir !== null;
    const kind: SourceObject["kind"] = isPost ? "post" : "page";
    if (postDir === DRAFTS_DIR && meta.draft === undefined) meta.draft = true;
    if (meta.publish_at !== undefined) validatePublishAt(meta.publish_at, filePath);

    // date & slug (frontmatter wins over the filename convention)
    let fileDate: Date | null = null;
    let slug = base;
    const dm = DATE_PREFIX.exec(base);
    if (dm) {
      fileDate = new Date(`${dm[1]}-${dm[2]}-${dm[3]}T12:00:00`);
      slug = dm[4];
    }
    if (meta.slug) slug = String(meta.slug);
    if (!meta.date && fileDate) meta.date = fileDate.toISOString().slice(0, 10);

    // normalize tags/categories to arrays so templates can always {{#each}}
    for (const field of ["tags", "categories"] as const) {
      const v = meta[field];
      if (typeof v === "string") {
        meta[field] = v.split(/[,，]/).map((s: string) => s.trim()).filter(Boolean);
      } else if (v !== undefined && v !== null && !Array.isArray(v)) {
        meta[field] = [String(v)];
      }
    }

    // /posts/<slug>/ for top-level posts, /posts/<subpath>/<slug>/ for posts
    // nested under _posts/ — subdirectories keep posts from colliding on the
    // same slug. Pages keep directory-style URLs:
    //   about/index.md → /about/   about.md → /about/   index.md → /
    // (the same rule applies to .markdown files)
    const subPath = isPost
      ? relToSource.slice(postDir!.length + 1, relToSource.length - base.length - ext.length)
      : "";
    let pageUrl: string;
    if (/(?:^|\/)index\.(?:md|markdown)$/i.test(relToSource)) {
      const dir = relToSource.slice(0, relToSource.lastIndexOf("/") + 1);
      pageUrl = `/${dir}`;
    } else pageUrl = `/${relToSource.replace(/\.(md|markdown)$/i, "")}/`;
    const url = meta.permalink ?? (isPost ? `/posts/${subPath}${slug}/` : pageUrl);

    const title = meta.title ?? markdownTitle(body) ?? slug;

    // `<!-- more -->` marks the excerpt: everything before it is the short
    // version shown on listing pages (author-controlled 前言/摘要). The
    // article page itself keeps the full content — the marker only controls
    // what listings show.
    const { body: mainBody, excerptSource } = splitMoreMarker(body);
    const imageConfig = resolveImagesConfig(ctx.options?.self?.images);
    const { rewrite, images, imageDimensions } = await collectImages(ctx, filePath, excerptSource === null ? [mainBody] : [excerptSource, mainBody], meta, imageConfig);
    // TeX is opt-in globally and may be overridden per article (`tex:`)
    const markdownExtensions: MarkdownExtension[] = Object.entries(ctx.helpers ?? {})
      .filter(([name, plugin]) => name.startsWith("markdown-it:") && typeof plugin === "function")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, plugin]) => plugin as MarkdownExtension);
    const markdownConfig = {
      tex: texForPage(resolveTexConfig((ctx.options as any)?.self?.markdown?.tex), meta.tex),
      plugins: markdownExtensions,
      images: imageDimensions,
    };
    const excerptHtml = excerptSource === null ? undefined : markdownToHtml(rewrite(excerptSource), markdownConfig);
    const fullBody = (excerptSource === null ? "" : rewrite(excerptSource)) + rewrite(mainBody);

    // the primary object for the markdown file itself, plus one derived
    // object per referenced local image
    return [
      {
        path: filePath,
        relPath: relToSource,
        url: String(url),
        kind,
        ext,
        meta: {
          ...meta,
          title: String(title),
          slug,
          _fileDate: fileDate ?? undefined,
          date: meta.date ?? (fileDate ? fileDate.toISOString().slice(0, 10) : ""),
        },
        body: fullBody,
        html: markdownToHtml(fullBody, markdownConfig),
        excerptHtml,
      },
      ...images,
    ];
  },
};

// --- long-post segmentation (pjax incremental loading) ----------------------
//
// Posts whose rendered body exceeds the threshold are split into segments at
// block boundaries. The page ships only the first segment plus a marker that
// lists every remaining fragment (seg/2.html, …); the fragments themselves
// also name their successor, so a theme can walk them one by one. A theme
// picks either style: the list lets it fetch several fragments at once (and
// resolve a `#anchor` that lives in a later part without waiting for scroll),
// the chain keeps working with themes that only look at `data-next`.

export const SEGMENT_DEFAULT_THRESHOLD = 8000;
export const SEGMENT_SIZE = 4000;

const segmentRequests = new Map<string, { enabled: boolean; threshold?: number; size?: number }>();
const segmentResults = new Map<string, string[]>();
const publishedUrls = new Map<string, string>();

function segmentKey(url: unknown): string {
  return typeof url === "string" ? url.replace(/\/+$/, "") || "/" : "";
}

export const filesHelper = {
  name: "ngwg-files-helper",
  version: "0.2.0",
  helpers: {
    filesRequestSegments(url: string, options: { threshold?: number; size?: number } = {}) {
      const key = segmentKey(url);
      if (!key) throw new Error("filesRequestSegments requires a page URL");
      segmentRequests.set(key, { enabled: true, threshold: options.threshold, size: options.size });
      return true;
    },
    filesRequestUnsegmented(url: string) {
      const key = segmentKey(url);
      if (!key) throw new Error("filesRequestUnsegmented requires a page URL");
      segmentRequests.set(key, { enabled: false });
      return true;
    },
    filesSegments(url: string) {
      return [...(segmentResults.get(segmentKey(url)) ?? [])];
    },
    filesSplitHtml(html: string, options: { threshold?: number; size?: number } = {}) {
      return splitHtmlContent(html, options.threshold, options.size);
    },
    filesUrl(value: string, baseurl = "/") {
      const known = publishedUrls.get(value);
      if (known) {
        const base = `/${String(baseurl).replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "");
        return known.startsWith("/") ? `${base}${known}` : `${base}/${known}`;
      }
      if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(value)) return value;
      const base = `/${String(baseurl).replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "");
      return `${base}/${value.replace(/^\/+/, "")}`;
    },
  },
  beginBuild() {
    segmentRequests.clear();
    segmentResults.clear();
    publishedUrls.clear();
  },
  buildData(_ctx: PluginContext, _data: any, sources: SourceObject[]) {
    for (const source of sources ?? []) {
      if (source.kind === "asset" && source.url) {
        publishedUrls.set(source.path, source.url);
        publishedUrls.set(source.relPath, source.url);
      }
    }
    return {};
  },
};

/**
 * Split rendered HTML into segments at *top-level* block boundaries
 * (a cut is only valid where the block-nesting depth is 0, so lists,
 * footnote sections and admonitions are never torn open). Returns null
 * when the body is short enough to ship as-is.
 */
export function splitHtmlSegments(
  html: string,
  threshold: number = SEGMENT_DEFAULT_THRESHOLD,
  size: number = SEGMENT_SIZE,
): string[] | null {
  if (html.length < threshold) return null;
  const tagRe = /<(\/?)(p|pre|ul|ol|li|blockquote|h[1-6]|div|table|figure|section)\b[^>]*>/g;
  const cuts: number[] = [];
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    if (m[1] === "/") {
      if (depth > 0) depth--;
      if (depth === 0) cuts.push(m.index + m[0].length);
    } else if (!/\/>$/.test(m[0])) {
      depth++;
    }
  }
  const parts: string[] = [];
  let pos = 0;
  for (const cut of cuts) {
    if (cut - pos >= size && cut < html.length) {
      parts.push(html.slice(pos, cut));
      pos = cut;
    }
  }
  parts.push(html.slice(pos));
  return parts.length > 1 ? parts : null;
}

/** Split an HTML body into its page portion and the fragments loaded later. */
export function splitHtmlContent(
  html: string,
  threshold: number = SEGMENT_DEFAULT_THRESHOLD,
  size: number = SEGMENT_SIZE,
): { first: string; remaining: string[] } | null {
  const segments = splitHtmlSegments(html, threshold, size);
  return segments ? { first: segments[0], remaining: segments.slice(1) } : null;
}

function segEndMarker(next: string | null, all?: string[]): string {
  if (!next) return "";
  const list = all && all.length ? ` data-segments="${all.join(" ")}"` : "";
  return `<div class="post-seg-end" data-next="${next}"${list}></div>`;
}

// --- i18n (theme translation strings) ----------------------------------------
//
// Core reads the theme's i18n/<lang>.yaml files and the requested language
// (config `language` or $NGWG_LANG) and hands both over via the deploy env.
// The deployer resolves the final language — requested → theme default →
// first available — deep-merges the default language under the selected one
// and injects the result into every page's root render context as `t`, next
// to `language` (canonical lang_REGION, e.g. "zh_CN") and `langAttr`
// (BCP-47 style for <html lang>, e.g. "zh-CN"). A theme without i18n files
// simply renders with an empty `t`.

function normalizeLangTag(raw: string | undefined | null): string {
  if (typeof raw !== "string") return "";
  const s = raw.trim().split(/[.@]/)[0];
  const parts = s.replace(/-/g, "_").split("_").filter(Boolean);
  if (parts.length === 0 || !/^[a-z]+$/i.test(parts[0])) return "";
  const lang = parts[0].toLowerCase();
  if (parts[1] === undefined) return lang;
  return /^[a-z0-9]+$/i.test(parts[1]) ? `${lang}_${parts[1].toUpperCase()}` : lang;
}

function deepMergeStrings(base: any, over: any): any {
  if (over === undefined || over === null) return base;
  const plain =
    (v: any) => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!plain(base) || !plain(over)) return over;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMergeStrings(out[k], v);
  return out;
}

/**
 * Resolve the theme i18n strings for a deploy run. Returns the merged string
 * table plus the resolved language tag ("" when the theme ships no i18n).
 */
export function resolveI18n(
  i18n: Record<string, Record<string, any>>,
  requested: string | undefined,
  defaultLanguage: string | undefined,
): { strings: Record<string, any>; language: string } {
  const keys = Object.keys(i18n);
  if (keys.length === 0) return { strings: {}, language: "" };

  // exact lang_REGION → bare language → any region variant of that language
  const pick = (tag: string | undefined): string | undefined => {
    if (!tag) return undefined;
    if (keys.includes(tag)) return tag;
    const lang = tag.split("_")[0];
    if (lang !== tag && keys.includes(lang)) return lang;
    return keys.filter((k) => k.startsWith(`${lang}_`)).sort()[0];
  };

  const def = normalizeLangTag(defaultLanguage);
  const layers = [...new Set([pick(def), pick(requested)].filter((k): k is string => !!k))];
  if (layers.length > 0) {
    let strings: Record<string, any> = {};
    for (const k of layers) strings = deepMergeStrings(strings, i18n[k]);
    return { strings, language: layers[layers.length - 1] };
  }
  // nothing matched (or nothing requested/declared): deterministic first key
  return { strings: i18n[keys.sort()[0]], language: keys.sort()[0] };
}

// --- Markdown runtime assets -------------------------------------------------
//
// The renderer emits KaTeX HTML (which needs its stylesheet + fonts) and bare
// `<pre class="mermaid">` blocks (which the browser renders with Mermaid's
// runtime). Both are copied from this plugin's own dependencies into
// public/assets/ only when the site actually uses them. Themes read
// site.extra.markdown.tex to decide whether to link the KaTeX stylesheet and
// load /assets/mermaid/mermaid.min.js from their own script.

const pluginRequire = createRequire(import.meta.url);

function packageRoot(name: string): string {
  return path.dirname(pluginRequire.resolve(`${name}/package.json`));
}

async function copyAsset(src: string, dest: string): Promise<void> {
  await copyFileIfAbsent(src, dest);
}

async function ensureKatexAssets(publicDir: string): Promise<void> {
  const dist = path.join(packageRoot("katex"), "dist");
  const dest = path.join(publicDir, "assets", "katex");
  await copyAsset(path.join(dist, "katex.min.css"), path.join(dest, "katex.min.css"));
  for (const font of await readdir(path.join(dist, "fonts"))) {
    await copyAsset(path.join(dist, "fonts", font), path.join(dest, "fonts", font));
  }
}

async function ensureMermaidAsset(publicDir: string): Promise<void> {
  await copyAsset(
    path.join(packageRoot("mermaid"), "dist", "mermaid.min.js"),
    path.join(publicDir, "assets", "mermaid", "mermaid.min.js"),
  );
}

async function ensureMarkdownAssets(ctx: PluginContext, env: any, tasks: RenderTask[]): Promise<void> {
  const globalTex = resolveTexConfig((ctx.options as any)?.self?.markdown?.tex);
  let katexNeeded = globalTex.enabled && globalTex.backend === "katex";
  let mermaidNeeded = false;
  for (const task of tasks) {
    const page = task.context?.page;
    if (!page) continue;
    const tex = texForPage(globalTex, page.meta?.tex);
    if (tex.enabled && tex.backend === "katex") katexNeeded = true;
    if (typeof page.html === "string" && page.html.includes('class="mermaid"')) mermaidNeeded = true;
  }
  if (katexNeeded) await ensureKatexAssets(env.publicDir);
  if (mermaidNeeded) await ensureMermaidAsset(env.publicDir);
}

// --- helper unit (ngwg-helper-v1) -------------------------------------------

/**
 * Publishes the effective TeX configuration (and which backends are actually
 * used) as site.extra.markdown.tex. Themes use `katex` to include the KaTeX
 * stylesheet only when a page renders KaTeX math.
 */
export const markdownHelper = {
  name: "ngwg-markdown-helper",
  version: "0.1.0",
  // no template helpers — this unit only contributes buildData
  helpers: {},

  buildData(ctx: PluginContext, data: any) {
    const globalTex = resolveTexConfig((ctx.options as any)?.self?.markdown?.tex);
    let katex = globalTex.enabled && globalTex.backend === "katex";
    let mathjax = globalTex.enabled && globalTex.backend === "mathjax";
    const pages = [...(data?.posts ?? []), ...(data?.pages ?? []), ...(data?.hiddenPosts ?? [])];
    for (const page of pages) {
      const tex = texForPage(globalTex, page.meta?.tex);
      if (!tex.enabled) continue;
      if (tex.backend === "katex") katex = true;
      else mathjax = true;
    }
    return { markdown: { tex: { enabled: globalTex.enabled, backend: globalTex.backend, katex, mathjax } } };
  },
};

// --- deployer units (ngwg-deployer-v1) ---------------------------------------
//
// Page tasks are dispatched by *layout suffix*, not by sniffing template
// syntax: the EJS unit declares templateExtensions [".ejs"], the mustache
// unit claims every other page layout. Both units share the same render
// pipeline (i18n resolution, layout fallback, long-post segmentation); only
// the final render call differs.

function makePageDeployer(engine: "ejs" | "mustache") {
  return {
    types: ["page" as const],
    // .ejs layouts go to this unit; the mustache unit has no constraint and
    // claims what is left (it is declared after the EJS unit)
    ...(engine === "ejs" ? { templateExtensions: [...EJS_EXTENSIONS] } : {}),

    async deploy(ctx: PluginContext, env: any, tasks: RenderTask[]): Promise<void> {
      await ensureMarkdownAssets(ctx, env, tasks);
      const pool = new Pool(env.concurrency ?? 8);
      // theme-scoped module loader: an EJS template resolves bare specifiers
      // from the theme's own node_modules (the packages its package.json
      // declares). Core installs missing theme dependencies before this point.
      const themeRoot = typeof env.theme?.root === "string" ? env.theme.root : undefined;
      const moduleLoader =
        engine === "ejs" && themeRoot ? createRequire(path.join(themeRoot, "package.json")) : undefined;
      // Theme libraries are loaded through EJS `require`. Node keeps those
      // CommonJS modules cached across dev rebuilds, even after Core reloads
      // the theme templates. Drop only entries rooted in this theme so the
      // next render sees edited theme libraries without disturbing host deps.
      if (moduleLoader && themeRoot) {
        for (const filename of Object.keys(moduleLoader.cache ?? {})) {
          if (isWithin(themeRoot, filename)) delete moduleLoader.cache[filename];
        }
      }
      // segment threshold: plugin option (plugins.files.option.segment_threshold)
      // wins over the theme's own segment_threshold; non-finite values fall back
      const rawThreshold = (ctx.options as any)?.self?.segment_threshold ?? env.theme?.config?.segment_threshold;
      const segThreshold = rawThreshold === undefined || !Number.isFinite(Number(rawThreshold))
        ? SEGMENT_DEFAULT_THRESHOLD
        : Number(rawThreshold);
      // chunk_size plugin option (plugins.<name>.option.chunk_size): target
      // segment length; any negative value disables segmentation entirely
      const rawChunk = (ctx.options as any)?.self?.chunk_size;
      const chunkSize = rawChunk === undefined ? SEGMENT_SIZE : Number(rawChunk);
      const segmentationEnabled = Number.isFinite(chunkSize) && chunkSize >= 0;

      // i18n: resolve the language for this whole deploy run
      const i18n: Record<string, Record<string, any>> = env.theme?.i18n ?? {};
      const requested = typeof env.language === "string" && env.language ? env.language : undefined;
      const { strings: tStrings, language } = resolveI18n(i18n, requested, env.theme?.config?.default_language);
      if (requested && language && language !== requested && !language.startsWith(`${requested.split("_")[0]}_`)) {
        ctx.log.warn(
          `language "${requested}" has no i18n file in this theme (available: ${Object.keys(i18n).sort().join(", ") || "none"}) — ` +
            `rendering with "${language}". Set "language" in ngwg.yaml or $NGWG_LANG to an available language.`,
        );
      } else if (!requested && !env.theme?.config?.default_language && Object.keys(i18n).length > 1) {
        ctx.log.warn(
          `theme i18n has ${Object.keys(i18n).length} languages and neither "language" (ngwg.yaml) nor $NGWG_LANG nor ` +
            `theme.yaml "default_language" is set — using "${language}". Declare default_language in theme.yaml.`,
        );
      }
      const langAttr = language.replace(/_/g, "-");

      await pool.run(tasks, async (task) => {
        ctx.log.debug(`write ${task.outPath}`);
        const layoutName = task.template ?? "index";
        let tpl = env.theme.layouts[layoutName];
        if (tpl === undefined) {
          // graceful fallbacks: any missing layout falls back to "page", then
          // to "index" (Core resolves the same chain when it builds tasks)
          const fallbackName =
            layoutName === "page"
              ? "index"
              : env.theme.layouts.page !== undefined
                ? "page"
                : "index";
          if (layoutName !== fallbackName && env.theme.layouts[fallbackName] !== undefined) {
            tpl = env.theme.layouts[fallbackName];
            ctx.log.warn(`layout "${layoutName}" not found in theme — falling back to "${fallbackName}"`);
          } else {
            throw new Error(
              `layout "${layoutName}" not found in theme (available: ${Object.keys(env.theme.layouts).join(", ")})`,
            );
          }
        }

        // long-post segmentation: swap the body for its first segment + lazy
        // marker, write the remaining segments as sibling fragment files.
        // The mutated body is NOT written back into the SourceObject — dev
        // reloads (e.g. a theme-only reset) re-deploy the same parsed objects
        // without re-parsing, so a mutated `page.html` would get segmented a
        // second time and corrupt the article.
        const page = task.context?.page;
        let bodyHtml = typeof page?.html === "string"
          ? applyBaseurlToHtml(page.html, env.site?.baseurl)
          : page?.html;
        let htmlSegments: { first: string; remaining: string[] } | undefined;
        const request = page ? segmentRequests.get(segmentKey(page.url)) : undefined;
        const shouldSegment = request ? request.enabled : page?.kind === "post" && !page?.meta?.no_segment;
        if (segmentationEnabled && shouldSegment && page && typeof bodyHtml === "string") {
          const threshold = request?.threshold ?? segThreshold;
          const size = request?.size ?? chunkSize;
          const split = splitHtmlContent(bodyHtml, threshold, size);
          if (split) {
            htmlSegments = split;
            const segs = [split.first, ...split.remaining];
            const baseDir = path.join(env.publicDir, String(page.url).replace(/^\//, ""));
            // every remaining fragment, in order, advertised on the first
            // marker so a theme can load them independently
            const urls = segs.slice(1).map((_, i) => `seg/${i + 2}.html`);
            segmentResults.set(segmentKey(page.url), urls.map((url) => `${String(page.url).replace(/\/+$/, "")}/${url}`));
            bodyHtml = segs[0] + segEndMarker(urls[0], urls);
            for (let k = 1; k < segs.length; k++) {
              const next = k + 1 < segs.length ? `seg/${k + 2}.html` : null;
              const file = path.join(baseDir, "seg", `${k + 1}.html`);
              ctx.log.debug(`write ${file}`);
              await writeText(file, segs[k] + segEndMarker(next));
            }
          }
        }

        // root render context: the task context plus the reserved i18n keys —
        // `t` (string table), `language` (lang_REGION) and `langAttr` (for
        // <html lang>). Helpers receive this object as `this`.
        const context = { ...(task.context ?? {}), t: tStrings, language, langAttr };
        if (page && (bodyHtml !== page.html || htmlSegments)) {
          context.page = { ...page, html: bodyHtml, ...(htmlSegments ? { htmlSegments } : {}) };
        }
        const partials = env.theme?.partials ?? {};
        const partialExts = env.theme?.partialExts ?? {};
        const html =
          engine === "ejs"
            ? renderEjs(tpl, context, env.helpers, partials, partialExts, {
                require: moduleLoader,
                // theme messages go through the build log so they carry its
                // level/format (silenced by --silent, verbose-only for debug)
                warn: (msg: string) => ctx.log.warn(msg),
                debug: (msg: string) => ctx.log.debug(msg),
              })
            : render(tpl, context, env.helpers, partials);
        await writeText(task.outPath, html);
      });
    },
  };
}

// mustache-style engine (generic page deployer: claims every layout suffix the
// EJS unit did not)
export const templateDeployer = {
  name: "ngwg-template-deployer",
  version: "0.2.1",
  ...makePageDeployer("mustache"),
};

// EJS engine, dispatched by the .ejs layout suffix
export const ejsDeployer = {
  name: "ngwg-ejs-deployer",
  version: "0.1.0",
  ...makePageDeployer("ejs"),
};

// The safety net: copies any task no other deployer claimed (theme assets,
// source files and binaries emitted by parsers). Page tasks reaching the
// fallback mean nothing claims page rendering — that is a misconfiguration,
// so it fails loudly instead of silently dropping pages.
export const fallbackDeployer = {
  name: "ngwg-fallback-deployer",
  version: "0.2.0",
  fallback: true,

  async deploy(ctx: PluginContext, env: any, tasks: RenderTask[]): Promise<void> {
    const unrenderable: string[] = [];
    const pool = new Pool(env.concurrency ?? 8);
    await pool.run(tasks, async (task) => {
      if (!task.copy) {
        unrenderable.push(task.outPath);
        return;
      }
      ctx.log.debug(`fallback copy ${task.outPath}`);
      await writeBytes(task.outPath, task.copy.content);
    });
    if (unrenderable.length > 0) {
      throw new Error(
        `${unrenderable.length} page task(s) reached the fallback deployer (e.g. "${unrenderable[0]}") — ` +
          `no deployer claimed page rendering. Declare a page deployer (ngwg-deployer-v1, e.g. Ngwg-files) ` +
          `before the fallback in ngwg.yaml.`,
      );
    }
  },
};

// ngwg-option-v1: opts in to the option system and publishes chunk_size (the
// target segment length for long-post segmentation; any negative value
// disables segmentation; the per-post no_segment frontmatter still wins),
// segment_threshold (the body length above which a post is segmented; wins
// over the theme's own segment_threshold) and markdown.tex (opt-in TeX:
// { enabled: false, backend: "katex" | "mathjax" }).
export const options = {
  name: "files-options",
  version: "0.3.0",
  public: ["chunk_size", "segment_threshold", "markdown", "images"],
  private: [],
  readShared: false,
};

export default {
  parsers: [markdownParser],
  deployers: [ejsDeployer, templateDeployer, assetDeployer, fallbackDeployer],
  helpers: [markdownHelper, filesHelper],
  options: [options],
};
