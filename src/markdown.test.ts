import { describe, expect, test } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import MarkdownIt from "markdown-it";
import { markdownParser } from "./index.ts";
import { markdownToHtml, type MarkdownExtension } from "./markdown.ts";
import sharp from "sharp";
import { processImage, resolveImagesConfig } from "./images.ts";
import { build } from "../../Ngwg-core/src/index.ts";
import { Logger } from "../../Ngwg-core/src/util/log.ts";

const doubleAngle: MarkdownExtension = (md: MarkdownIt) => {
  md.inline.ruler.before("emphasis", "double-angle", (state, silent) => {
    const match = /^<<([^>]+)>>/.exec(state.src.slice(state.pos));
    if (!match) return false;
    if (!silent) {
      const token = state.push("text", "", 0);
      token.content = `extended:${match[1]}`;
    }
    state.pos += match[0].length;
    return true;
  });
};

describe("markdown extensions", () => {
  test("applies supplied markdown-it plugins without changing default rendering", () => {
    expect(markdownToHtml("<<hello>>", { plugins: [doubleAngle] })).toContain("extended:hello");
    expect(markdownToHtml("<<hello>>")).not.toContain("extended:hello");
  });

  test("keeps renderers isolated by extension set", () => {
    expect(markdownToHtml("<<one>>", { plugins: [doubleAngle] })).toContain("extended:one");
    expect(markdownToHtml("<<two>>")).not.toContain("extended:two");
  });
});

describe("image dimensions", () => {
  test("responsive assets follow source-image changes and remove stale outputs", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ngwg-responsive-reload-"));
    try {
      const posts = path.join(root, "source", "_posts");
      const theme = path.join(root, "theme");
      const image = path.join(posts, "cover.png");
      await mkdir(posts, { recursive: true });
      await mkdir(path.join(theme, "layout"), { recursive: true });
      await writeFile(path.join(theme, "theme.yaml"), "name: image-test\nengines:\n  ngwg: '>=0.3.0 <0.4.0'\nlayouts:\n  index: index\n  post: post\n");
      await writeFile(path.join(theme, "layout", "index.ejs"), '<% for (const p of site.posts) { %><img src="<%= p.meta.cover %>"><% } %>');
      await writeFile(path.join(theme, "layout", "post.ejs"), '<img src="<%= page.meta.cover %>"><%- page.html %>');
      await writeFile(path.join(root, "ngwg.yaml"), `title: Images\ntheme: ${theme}\nplugins:\n  files:\n    option:\n      images:\n        widths: [160, 320]\n        format: webp\n`);
      await writeFile(path.join(posts, "article.md"), "---\ncover: ./cover.png\n---\n![cover](cover.png)");
      await writeFile(path.join(posts, "other.md"), "---\ncover: cover.png\n---\nNo inline image.");
      const writeImage = async (background: string) => writeFile(image, await sharp({ create: { width: 640, height: 480, channels: 3, background } }).png().toBuffer());
      await writeImage("red");
      const engine = await build(root, { log: new Logger("ngwg", "silent"), defaultPlugins: { files: path.resolve(import.meta.dir, "..") } });
      const output = path.join(root, "public");
      const post = path.join(output, "posts", "article", "index.html");
      const before = await readFile(post, "utf8");
      const assets = (html: string) => [...html.matchAll(/\/assets\/images\/[^\s",]+/g)].map((match) => match[0]);
      const oldAssets = [...new Set(assets(before))];
      expect(oldAssets).toHaveLength(3);
      const coverOnly = path.join(output, "posts", "other", "index.html");
      expect(assets(await readFile(coverOnly, "utf8"))).toEqual([oldAssets[0]]);
      await writeImage("blue");
      await engine.run({ reset: "sources", changed: [image] });
      const after = await readFile(post, "utf8");
      expect(after).not.toBe(before);
      expect(after).toContain('width="640" height="480"');
      expect(after).toContain("160w");
      expect(after).toContain("320w");
      const newCover = assets(after)[0];
      expect(newCover).toMatch(/^\/assets\/images\/[a-f0-9]+-cover\.webp$/);
      expect(assets(await readFile(coverOnly, "utf8"))).toEqual([newCover]);
      expect(assets(await readFile(path.join(output, "index.html"), "utf8"))).toEqual([newCover, newCover]);
      for (const url of oldAssets) expect(await Bun.file(path.join(output, url)).exists()).toBe(false);
      for (const url of assets(after)) expect(await Bun.file(path.join(output, url)).exists()).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads metadata by default and emits it without changing bytes", async () => {
    const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: "red" } }).png().toBuffer();
    const input = new Uint8Array(png);
    const processed = await processImage(input, resolveImagesConfig(undefined));
    expect(processed.dimensions).toEqual({ width: 640, height: 480 });
    expect(processed.primary).toBeUndefined();
    const html = markdownToHtml("![cover](/assets/cover.png)", {
      images: { "/assets/cover.png": { width: 640, height: 480 } },
    });
    expect(html).toContain('<img src="/assets/cover.png" alt="cover" width="640" height="480">');
  });

  test("creates responsive variants with configured format and quality", async () => {
    const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: "blue" } }).png().toBuffer();
    const result = await processImage(new Uint8Array(png), resolveImagesConfig({ widths: [320, 640], sizes: "(max-width: 600px) 100vw, 600px", format: "webp", quality: 72 }));
    expect(result.responsive.map((image) => image.width)).toEqual([320, 640]);
    expect(result.responsive.every((image) => image.format === "webp")).toBe(true);
    expect(result.dimensions).toEqual({ width: 640, height: 480 });
  });

  test("progressive_image encodes JPEG, PNG, and GIF with interlaced scans", async () => {
    const source = sharp({ create: { width: 64, height: 64, channels: 3, background: "#3478ab" } });
    const inputs = await Promise.all([
      source.clone().jpeg().toBuffer(),
      source.clone().png().toBuffer(),
      source.clone().gif().toBuffer(),
    ]);
    for (const input of inputs) {
      const result = await processImage(new Uint8Array(input), resolveImagesConfig(undefined, true));
      expect(result.primary).toBeDefined();
      const metadata = await sharp(result.primary!.bytes, { animated: true }).metadata();
      expect(metadata.isProgressive).toBe(true);
    }
    expect(() => resolveImagesConfig(undefined, "true")).toThrow(/progressive_image/);
  });

  test("parser applies progressive_image from plugin options", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ngwg-progressive-image-"));
    const source = path.join(root, "source");
    const postDir = path.join(source, "_posts");
    const image = path.join(postDir, "cover.png");
    try {
      await mkdir(postDir, { recursive: true });
      await writeFile(image, await sharp({ create: { width: 80, height: 60, channels: 3, background: "red" } }).png().toBuffer());
      const result = await markdownParser.parseFile({
        rootDir: root,
        config: { source_dir: "source" },
        options: { self: { progressive_image: true } },
        helpers: {},
        relPath: (filePath: string) => path.relative(source, filePath).replace(/\\/g, "/"),
        yaml: { parse: () => ({}) },
      } as any, path.join(postDir, "post.md"), new TextEncoder().encode("![cover](cover.png)"));
      const asset = (result as any[]).find((item) => item.kind === "asset");
      expect(asset).toBeDefined();
      expect((await sharp(asset.raw).metadata()).isProgressive).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("rejects invalid image settings", () => {
    expect(() => resolveImagesConfig({ widths: [0] })).toThrow(/images.widths/);
    expect(() => resolveImagesConfig({ quality: 101 })).toThrow(/images.quality/);
  });

  test("parser carries dimensions to derived assets and rendered HTML", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ngwg-image-dimensions-"));
    const source = path.join(root, "source");
    const postDir = path.join(source, "_posts");
    const image = path.join(postDir, "cover.png");
    const png = new Uint8Array(await sharp({ create: { width: 320, height: 200, channels: 3, background: "red" } }).png().toBuffer());
    try {
      await mkdir(postDir, { recursive: true });
      await writeFile(image, png);
      const result = await markdownParser.parseFile({
        rootDir: root,
        config: { source_dir: "source" },
        options: { self: { images: { widths: [160], format: "webp", quality: 75, sizes: "100vw" } } },
        helpers: {},
        relPath: (filePath: string) => path.relative(source, filePath).replace(/\\/g, "/"),
        yaml: { parse: () => ({}) },
      } as any, path.join(postDir, "post.md"), new TextEncoder().encode("![cover](cover.png)"));
      const [page, asset] = result as any[];
      expect(page.html).toContain('width="320" height="200"');
      expect(page.html).toContain('srcset="');
      expect(page.html).toContain('sizes="100vw"');
      expect(asset.meta.width).toBe(160);
      expect(asset.meta.height).toBe(100);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
