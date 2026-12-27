import { minify } from "html-minifier-terser";

export function resolveHtmlMinify(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new Error("plugins.files.option.html_minify must be a boolean");
  return value;
}

/** Compress HTML documents and fragments without rewriting embedded programs. */
export async function minifyHtmlOutput(file: string, html: string, enabled: boolean): Promise<string> {
  if (!enabled || !/\.html?$/i.test(file)) return html;
  try {
    return await minify(html, {
      collapseWhitespace: true,
      conservativeCollapse: true,
      // Comments can be runtime markers. Keep them along with explicit tags,
      // quoted attributes, raw script/style text, and preformatted content.
      removeComments: false,
      removeOptionalTags: false,
      removeAttributeQuotes: false,
      keepClosingSlash: true,
      canCollapseWhitespace: (tag, _attrs, defaultFn) => tag !== "code" && defaultFn(tag),
      canTrimWhitespace: (tag, _attrs, defaultFn) => tag !== "code" && defaultFn(tag),
      minifyJS: false,
      minifyCSS: false,
      minifyURLs: false,
    });
  } catch (error) {
    throw new Error(`${file}: cannot minify HTML: ${(error as Error).message}`);
  }
}

export async function minifyHtmlBytes(file: string, bytes: Uint8Array, enabled: boolean): Promise<Uint8Array> {
  if (!enabled || !/\.html?$/i.test(file)) return bytes;
  let html: string;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${file}: HTML minification requires UTF-8 input; convert the file or set plugins.files.option.html_minify to false`);
  }
  return new TextEncoder().encode(await minifyHtmlOutput(file, html, enabled));
}
