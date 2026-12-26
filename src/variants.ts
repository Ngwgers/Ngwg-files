import * as path from "node:path";
import { applyBaseurlToHtml } from "./html.ts";

interface Task {
  outPath: string;
  template?: string;
  templateExt?: string;
  context?: Record<string, any>;
  copy?: unknown;
}

interface Variant {
  name: string;
  output: string;
  layout?: string;
  segments: boolean;
}

export interface PagePlan {
  renders: Array<{ outPath: string; layout: string; templateExt?: string; context: Record<string, any> }>;
  fragments: Array<{ outPath: string; html: string }>;
  urls: string[];
}

type Split = (html: string, threshold?: number, size?: number) => { first: string; remaining: string[] } | null;

function outputPath(root: string, url: string): string {
  let decoded: string;
  try { decoded = decodeURIComponent(url); }
  catch { throw new Error(`invalid output URL encoding: ${url}`); }
  const resolved = path.resolve(root, decoded.replace(/^\/+/, ""));
  if (decoded.includes("\\") || /[\x00-\x1f\x7f]/.test(decoded) || !resolved.startsWith(path.resolve(root) + path.sep)) {
    throw new Error(`refusing to write outside public dir: ${url}`);
  }
  return resolved;
}

function clone(value: any, seen = new Map<any, any>()): any {
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value);
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return value;
  const result: any = Array.isArray(value) ? [] : {};
  seen.set(value, result);
  for (const key of Object.keys(value)) result[key] = clone(value[key], seen);
  return result;
}

function marker(next?: string, urls?: string[]): string {
  if (!next) return "";
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `<div class="post-seg-end" data-next="${escape(next)}"${urls ? ` data-segments="${escape(urls.join(" "))}"` : ""}></div>`;
}

function variantsFor(config: any, task: Task): Variant[] {
  const declarations = config?.render_variants;
  if (declarations === undefined) return [];
  if (!declarations || typeof declarations !== "object" || Array.isArray(declarations)) {
    throw new Error("theme render_variants must be an object keyed by variant name");
  }
  const variants: Variant[] = [];
  for (const [name, value] of Object.entries(declarations) as Array<[string, any]>) {
    if (!/^[A-Za-z0-9_-]+$/.test(name) || name === "default" || !value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`invalid render variant "${name}"`);
    }
    if (value.enabled !== undefined && typeof value.enabled !== "boolean") throw new Error(`render variant "${name}" enabled must be a boolean`);
    if (value.enabled_if !== undefined && typeof value.enabled_if !== "string") throw new Error(`render variant "${name}" enabled_if must be a theme key`);
    if (value.enabled === false || (value.enabled_if && !value.enabled_if.split(".").reduce((v: any, key: string) => v?.[key], config))) continue;
    let output: string;
    try { output = decodeURIComponent(value.output); }
    catch { throw new Error(`render variant "${name}" requires a safe output filename`); }
    if (typeof value.output !== "string" || !output || output === "." || output === ".." || /[\\/\s?#\x00-\x1f\x7f]/.test(output)) {
      throw new Error(`render variant "${name}" output must be a single safe filename`);
    }
    if (value.layout !== undefined && (typeof value.layout !== "string" || !value.layout)) throw new Error(`render variant "${name}" layout must be a name`);
    if (value.segments !== undefined && typeof value.segments !== "boolean") throw new Error(`render variant "${name}" segments must be a boolean`);
    if (value.kind !== undefined && !["all", "post", "page", "generated"].includes(value.kind)) throw new Error(`render variant "${name}" has an invalid kind`);
    for (const key of ["include_layouts", "exclude_layouts"]) {
      if (value[key] !== undefined && (!Array.isArray(value[key]) || !value[key].every((v: any) => typeof v === "string"))) {
        throw new Error(`render variant "${name}" ${key} must be an array of layout names`);
      }
    }
    if (task.copy || !task.context?.page || typeof task.context.page.url !== "string") continue;
    if (value.kind && value.kind !== "all" && value.kind !== (task.context.page.kind ?? "generated")) continue;
    if (value.include_layouts && !value.include_layouts.includes(task.template ?? "index")) continue;
    if (value.exclude_layouts?.includes(task.template ?? "index")) continue;
    variants.push({ name, output: value.output, layout: value.layout, segments: value.segments === true });
  }
  return variants;
}

/** Prepare a logical page once; each render receives its own page data. */
export function preparePage(ctx: any, env: any, task: Task, request: any, split: Split): PagePlan {
  const config = env.theme?.config ?? {};
  const variants = variantsFor(config, task);
  const page = task.context?.page;
  const full = typeof page?.html === "string" ? applyBaseurlToHtml(page.html, env.site?.baseurl) : page?.html;
  const legacy = config.render_variants === undefined;
  const options = ctx.options?.self ?? {};
  const chunk = options.chunk_size === undefined ? 4000 : Number(options.chunk_size);
  const rawThreshold = options.segment_threshold ?? config.segment_threshold;
  const threshold = rawThreshold === undefined || !Number.isFinite(Number(rawThreshold)) ? 8000 : Number(rawThreshold);
  const eligible = legacy ? (request ? request.enabled : page?.kind === "post") : variants.some((v) => v.segments);
  const size = request?.size ?? chunk;
  const segmented = eligible && !page?.meta?.no_segment && request?.enabled !== false &&
    Number.isFinite(chunk) && chunk >= 0 && Number.isFinite(size) && size >= 0 && typeof full === "string"
    ? split(full, request?.threshold ?? threshold, size) : null;
  const dirUrl = String(page?.url ?? "/").replace(/\/+$/, "");
  const fragmentUrls = segmented?.remaining.map((_, i) => `${dirUrl}/seg/${i + 2}.html`) ?? [];
  const base = `/${String(env.site?.baseurl ?? "/").replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "");
  const publicUrls = fragmentUrls.map((url) => url.startsWith(base + "/") ? url : base + url);
  const fragments = segmented?.remaining.map((html, i) => ({
    outPath: outputPath(env.publicDir, fragmentUrls[i]),
    html: html + marker(legacy ? (i + 1 < fragmentUrls.length ? `seg/${i + 3}.html` : undefined) : publicUrls[i + 1]),
  })) ?? [];
  const outputs: Array<Variant | undefined> = [undefined, ...variants];
  const renders = outputs.map((variant) => {
    const useSegments = !!segmented && (variant ? variant.segments : legacy);
    const body = useSegments ? segmented!.first + marker(legacy ? "seg/2.html" : publicUrls[0], legacy ? fragmentUrls.map((_, i) => `seg/${i + 2}.html`) : publicUrls) : full;
    const layout = variant?.layout ?? task.template ?? "index";
    if (variant?.layout && env.theme.layouts[layout] === undefined) throw new Error(`render variant "${variant.name}" layout "${layout}" not found`);
    return {
      outPath: variant ? outputPath(env.publicDir, `${dirUrl}/${variant.output}`) : task.outPath,
      layout,
      templateExt: variant?.layout ? env.theme.layoutExts?.[layout] : task.templateExt,
      // Materialize only while rendering this page, rather than retaining
      // cloned page graphs for every route until the end of the build.
      get context() {
        const context = { ...(task.context ?? {}) };
        if (page) {
          context.page = clone(page);
          context.page.html = body;
          delete context.page.htmlSegments;
          if (useSegments) context.page.htmlSegments = { first: segmented!.first, remaining: [...segmented!.remaining], urls: [...publicUrls] };
        }
        context.renderVariant = { name: variant?.name ?? "default", primary: !variant, url: page?.url, output: variant?.output ?? path.basename(task.outPath), segmented: useSegments };
        return context;
      },
    };
  });
  return { renders, fragments, urls: fragmentUrls };
}
