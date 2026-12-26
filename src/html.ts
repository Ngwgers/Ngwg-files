/** Apply a site's baseurl to root-relative resource and navigation URLs. */
export function applyBaseurlToHtml(html: string, value: unknown): string {
  const base = `/${String(value ?? "/").replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "");
  if (!base) return html;

  const rewriteUrl = (url: string): string => {
    if (!url.startsWith("/") || url.startsWith("//")) return url;
    const pathEnd = url.search(/[?#]/);
    const pathname = pathEnd < 0 ? url : url.slice(0, pathEnd);
    if (pathname === base || pathname.startsWith(base + "/")) return url;
    return `${base}${url}`;
  };
  const rewriteSrcset = (srcset: string): string =>
    srcset.replace(/(^|,)\s*([^\s,]+)(\s+[^,]*)?/g, (_match, prefix: string, url: string, suffix = "") =>
      `${prefix}${prefix ? " " : ""}${rewriteUrl(url)}${suffix}`,
    );

  let output = "";
  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);
    if (open < 0) return output + html.slice(cursor);
    output += html.slice(cursor, open);
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end < 0) return output + html.slice(open);
      output += html.slice(open, end + 3);
      cursor = end + 3;
      continue;
    }
    if (!/^<[A-Za-z][\w:-]*\b/.test(html.slice(open))) {
      output += "<";
      cursor = open + 1;
      continue;
    }

    let end = open + 1;
    let quote = "";
    for (; end < html.length; end++) {
      const char = html[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === "\"" || char === "'") {
        quote = char;
      } else if (char === ">") {
        break;
      }
    }
    if (end >= html.length) return output + html.slice(open);
    const tag = html.slice(open, end + 1).replace(
      /(\s)(href|src|poster|srcset)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
      (_match, space: string, name: string, equals: string, double?: string, single?: string, bare?: string) => {
        const original = double ?? single ?? bare ?? "";
        const rewritten = name.toLowerCase() === "srcset"
          ? rewriteSrcset(original)
          : rewriteUrl(original);
        const quoteChar = double !== undefined ? '"' : single !== undefined ? "'" : "";
        return `${space}${name}${equals}${quoteChar}${rewritten}${quoteChar}`;
      },
    );
    output += tag;
    cursor = end + 1;
  }
  return output;
}
