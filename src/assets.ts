import * as path from "node:path";
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { minifyHtmlBytes, resolveHtmlMinify } from "./minify.ts";

interface AssetTask {
  outPath: string;
  copy?: { content: Uint8Array };
}

function within(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function outputPath(root: string, url: string): string {
  let decoded: string;
  try { decoded = decodeURIComponent(url); } catch { throw new Error(`asset_build output "${url}" has invalid URL encoding`); }
  if (!decoded.startsWith("/assets/") || /[\\?#\u0000-\u001f]/.test(decoded) || decoded.split("/").some((part) => part === "." || part === "..")) {
    throw new Error(`asset_build output "${url}" must be a file URL under /assets/ without traversal, query, or hash`);
  }
  const file = path.resolve(root, decoded.slice(1));
  if (!within(root, file)) throw new Error(`asset_build output "${url}" escapes publicDir`);
  return file;
}

async function exists(file: string): Promise<boolean> {
  try { await lstat(file); return true; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function validateOutput(root: string, file: string): Promise<void> {
  if (!within(root, file)) throw new Error(`asset output "${file}" escapes publicDir`);
  const realRoot = await realpath(root);
  let ancestor = path.dirname(file);
  while (true) {
    try {
      const real = await realpath(ancestor);
      if (real !== realRoot && !within(realRoot, real)) throw new Error(`asset output "${file}" resolves through a symlink outside publicDir`);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      ancestor = path.dirname(ancestor);
    }
  }
}

/** Bundle declared theme browser entries and copy the remaining asset tasks. */
export async function deployAssets(ctx: any, env: any, tasks: AssetTask[]): Promise<void> {
  const htmlMinify = resolveHtmlMinify(ctx.options?.self?.html_minify);
  const root = path.resolve(env.publicDir);
  const config = env.theme?.config?.asset_build;
  const pending = new Map<string, Uint8Array>();
  const claimed = new Map<string, AssetTask>();
  for (const task of tasks) {
    const file = path.resolve(task.outPath);
    await validateOutput(root, file);
    if (!task.copy) throw new Error(`invalid asset task "${task.outPath}"`);
    if (claimed.has(file)) throw new Error(`asset output path collision: "${path.relative(root, file)}"`);
    claimed.set(file, task);
  }
  const replacements = new Set<string>();
  const stage = async (file: string, bytes: Uint8Array, replaceSource = false) => {
    await validateOutput(root, file);
    if (pending.has(file) || claimed.has(file) && !replaceSource || await exists(file)) {
      throw new Error(`asset output path collision: "${path.relative(root, file)}". Rename the asset_build output or conflicting source/theme asset, then rerun ngwg build.`);
    }
    if (replaceSource) replacements.add(file);
    pending.set(file, bytes);
  };
  if (config !== undefined) {
    if (!config || typeof config !== "object" || Array.isArray(config) || !config.entries || typeof config.entries !== "object" || Array.isArray(config.entries)) {
      throw new Error("theme.yaml asset_build.entries must map /assets/output.js or .css URLs to theme-relative source paths; correct the declaration, then rerun ngwg build.");
    }
    const themeRoot = await realpath(env.theme.root);
    for (const [url, source] of Object.entries(config.entries)) {
      if (typeof source !== "string" || !source || path.isAbsolute(source)) {
        throw new Error(`asset_build entry "${url}" must name a theme-relative source file`);
      }
      const entry = await realpath(path.resolve(themeRoot, source)).catch(() => null);
      if (!entry || !within(themeRoot, entry)) throw new Error(`asset_build entry "${source}" is missing or outside the theme; correct theme.yaml, then rerun ngwg build.`);
      const ext = path.extname(entry).toLowerCase();
      const target = outputPath(root, url);
      if (![".js", ".mjs", ".ts", ".tsx", ".jsx", ".css"].includes(ext) || path.extname(target) !== (ext === ".css" ? ".css" : ".js")) {
        throw new Error(`asset_build entry "${source}" needs a JS/TS or CSS source and a matching .js or .css output URL`);
      }
      const result = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        format: "esm",
        splitting: false,
        minify: config.minify !== false,
        sourcemap: "none",
        naming: { entry: path.basename(target), asset: "[name]-[hash].[ext]" },
        write: false,
      });
      if (!result.success) throw new Error(`asset_build failed for "${source}": ${result.logs.map(String).join("\n")}. Check theme dependencies and imports, then rerun ngwg build.`);
      for (const output of result.outputs) {
        const outputFile = path.resolve(path.dirname(target), output.path);
        // Only the actual theme source compiled in place may replace a
        // static task. Unrelated source assets still fail on collision.
        const staticTask = claimed.get(outputFile);
        const sourceRelative = path.relative(themeRoot, entry);
        const replaceSource = outputFile === target &&
          outputFile === path.resolve(root, sourceRelative) && !!staticTask?.copy &&
          (env.theme.assets ?? []).some((asset: any) =>
            path.resolve(root, asset.relPath) === outputFile &&
            Buffer.from(asset.content).equals(Buffer.from(staticTask.copy!.content)));
        await stage(outputFile, new Uint8Array(await output.arrayBuffer()), replaceSource);
      }
    }
  }
  for (const [file, task] of claimed) {
    if (replacements.has(file)) continue;
    await stage(file, task.copy!.content, true);
  }
  for (const [file, bytes] of pending) {
    ctx.log.debug(`write ${file}`);
    await validateOutput(root, file);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, await minifyHtmlBytes(file, bytes, htmlMinify));
  }
}

export const assetDeployer = {
  name: "ngwg-asset-deployer",
  version: "1.0.0",
  types: ["asset" as const],
  deploy: deployAssets,
};
