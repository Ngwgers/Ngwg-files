import { afterEach, beforeEach, expect, test } from "bun:test";
import * as path from "node:path";
import * as os from "node:os";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { deployAssets } from "./assets.ts";
import { build } from "../../Ngwg-core/src/index.ts";
import { Logger } from "../../Ngwg-core/src/util/log.ts";

let root: string;
let theme: string;
let output: string;
const ctx = { log: { debug() {} } };
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "ngwg-assets-"));
  theme = path.join(root, "theme");
  output = path.join(root, "public");
  await mkdir(theme);
  await mkdir(output);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
async function file(name: string, content: string) {
  const target = path.join(theme, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}
function env(entries?: Record<string, string>) {
  return { publicDir: output, theme: { root: theme, config: entries ? { asset_build: { entries } } : {} } };
}

test("bundles TS, local npm imports, and CSS imports", async () => {
  await file("browser/main.ts", 'import { greeting } from "fixture-package"; (globalThis as any).message = greeting;');
  await file("node_modules/fixture-package/package.json", JSON.stringify({ name: "fixture-package", main: "index.js" }));
  await file("node_modules/fixture-package/index.js", 'export const greeting = "bundled greeting";');
  await file("browser/main.css", '@import "./palette.css"; body { color: var(--ink); }');
  await file("browser/palette.css", ':root { --ink: #123456; }');
  await deployAssets(ctx, env({ "/assets/site.js": "browser/main.ts", "/assets/site.css": "browser/main.css" }), []);
  const js = await readFile(path.join(output, "assets/site.js"), "utf8");
  const css = await readFile(path.join(output, "assets/site.css"), "utf8");
  expect(js).toContain("bundled greeting");
  expect(js).not.toContain("fixture-package");
  expect(css).toContain("--ink");
  expect(css).not.toContain("@import");
});

test("default deployment copies static assets unchanged", async () => {
  const content = new Uint8Array([0, 1, 42, 255]);
  await deployAssets(ctx, env(), [{ outPath: path.join(output, "assets/raw.bin"), copy: { content } }]);
  expect(new Uint8Array(await readFile(path.join(output, "assets/raw.bin")))).toEqual(content);
});

test("bundled CSS preserves referenced image bytes as a data URL", async () => {
  await file("client/main.css", 'body { background: url("./dot.png"); }');
  const binary = "fixture image bytes";
  await file("client/dot.png", binary);
  await deployAssets(ctx, env({ "/assets/nested/site.css": "client/main.css" }), []);
  const css = await readFile(path.join(output, "assets/nested/site.css"), "utf8");
  const reference = /url\(["']?([^\s)"']+)/.exec(css)?.[1];
  expect(reference).toBeDefined();
  expect(reference).toBe(`data:image/png;base64,${Buffer.from(binary).toString("base64")}`);
});

test("rejects traversal and external entry symlinks", async () => {
  await file("browser/main.ts", "console.log(1);");
  await expect(deployAssets(ctx, env({ "/assets/%2e%2e/escape.js": "browser/main.ts" }), [])).rejects.toThrow(/traversal/);
  await writeFile(path.join(root, "outside.ts"), "console.log(2);");
  await symlink(path.join(root, "outside.ts"), path.join(theme, "linked.ts"));
  await expect(deployAssets(ctx, env({ "/assets/site.js": "linked.ts" }), [])).rejects.toThrow(/outside/);
});

test("rejects output symlink parents without writing outside public", async () => {
  const outside = path.join(root, "outside");
  await mkdir(outside);
  await symlink(outside, path.join(output, "assets"));
  await expect(deployAssets(ctx, env(), [{ outPath: path.join(output, "assets/escape.txt"), copy: { content: new Uint8Array([1]) } }])).rejects.toThrow(/outside|symlink/);
  expect(await Bun.file(path.join(outside, "escape.txt")).exists()).toBe(false);
});

test("rejects bundle versus static output and duplicate task collisions", async () => {
  await file("browser/main.ts", "console.log(1);");
  const task = { outPath: path.join(output, "assets/site.js"), copy: { content: new Uint8Array([1]) } };
  await expect(deployAssets(ctx, env({ "/assets/site.js": "browser/main.ts" }), [task])).rejects.toThrow(/collision/);
  await expect(deployAssets(ctx, env(), [task, task])).rejects.toThrow(/collision/);
});

test("a failed bundle preserves the published site through Core output transaction", async () => {
  await file("theme.yaml", "name: asset-test\nengines:\n  ngwg: '>=0.3.0 <0.4.0'\nlayouts:\n  index: index\nasset_build:\n  entries:\n    /assets/site.js: browser/main.ts\n");
  await file("layout/index.ejs", "<main>stable</main>");
  await file("browser/main.ts", "globalThis.message = 'stable';");
  await writeFile(path.join(root, "ngwg.yaml"), `title: Test\ntheme: ${theme}\n`);
  const engine = await build(root, { log: new Logger("ngwg", "silent"), defaultPlugins: { files: path.resolve(import.meta.dir, "..") } });
  const previous = await readFile(path.join(output, "index.html"), "utf8");
  const previousJs = await readFile(path.join(output, "assets/site.js"), "utf8");
  await file("browser/main.ts", 'import "missing-package";');
  await expect(engine.run({ reset: "theme" })).rejects.toThrow(/asset_build failed|Bundle failed/);
  expect(await readFile(path.join(output, "index.html"), "utf8")).toBe(previous);
  expect(await readFile(path.join(output, "assets/site.js"), "utf8")).toBe(previousJs);
});
