import { describe, expect, test } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { minifyHtmlBytes, minifyHtmlOutput, resolveHtmlMinify } from "./minify.ts";
import { build } from "../../Ngwg-core/src/index.ts";
import { Logger } from "../../Ngwg-core/src/util/log.ts";

describe("HTML output minification", () => {
  test("defaults to enabled and validates the option", () => {
    expect(resolveHtmlMinify(undefined)).toBe(true);
    expect(resolveHtmlMinify(false)).toBe(false);
    expect(() => resolveHtmlMinify("true")).toThrow(/must be a boolean/);
  });

  test("reduces markup whitespace while preserving inline text and preformatted content", async () => {
    const source = "<!doctype html>\n<html>\n  <body>\n    <p>before <strong>inside</strong> after</p>\n    <pre>  line one\n    line two  </pre>\n    <textarea>  text\n area </textarea>\n  </body>\n</html>\n";
    const output = await minifyHtmlOutput("index.html", source, true);
    expect(output.length).toBeLessThan(source.length);
    expect(output).toContain("before <strong>inside</strong> after");
    expect(output).toContain("<pre>  line one\n    line two  </pre>");
    expect(output).toContain("<textarea>  text\n area </textarea>");
    expect(await minifyHtmlOutput("code.html", "<code>  a\n   b</code>", true)).toBe("<code>  a\n   b</code>");
  });

  test("preserves comments, script/style text, and HTML fragment boundaries", async () => {
    const source = '<!-- segment marker --><script>window.value = "a  b";</script><style>.a { content: "a  b" }</style><div> next </div>';
    const output = await minifyHtmlOutput("cards.html", source, true);
    expect(output).toContain("<!-- segment marker -->");
    expect(output).toContain('window.value = "a  b";');
    expect(output).toContain('.a { content: "a  b" }');
    expect(output).toContain("<div> next </div>");
    expect(await minifyHtmlOutput("icons.html", '<path d="M1 2"/>', true)).toBe('<path d="M1 2"/>');
    expect(await minifyHtmlOutput("cards.html", source, false)).toBe(source);
  });

  test("minifies UTF-8 static HTML and leaves other files byte-identical", async () => {
    const html = new TextEncoder().encode("<p>文档</p>\n");
    expect(new TextDecoder().decode(await minifyHtmlBytes("page.html", html, true))).toBe("<p>文档</p> ");
    const binary = new Uint8Array([0, 255, 10]);
    expect(await minifyHtmlBytes("asset.bin", binary, true)).toBe(binary);
  });

  test("applies the option to rendered pages and static HTML during a site build", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ngwg-html-minify-"));
    try {
      const theme = path.join(root, "theme");
      await mkdir(path.join(theme, "layout"), { recursive: true });
      await mkdir(path.join(root, "source"), { recursive: true });
      await writeFile(path.join(theme, "theme.yaml"), "name: minify-test\nengines:\n  ngwg: '>=0.3.0 <0.4.0'\nlayouts:\n  index: index\n");
      await writeFile(path.join(theme, "layout", "index.ejs"), "<!doctype html>\n<html>\n  <body>\n    <main>Rendered page</main>\n  </body>\n</html>\n");
      await writeFile(path.join(root, "source", "index.md"), "Home page");
      await writeFile(path.join(root, "source", "fragment.html"), "<!-- marker -->\n<div>\n  Static page\n</div>\n");

      for (const [setting, compressed] of [["{}", true], ["{ html_minify: false }", false]] as const) {
        await writeFile(path.join(root, "ngwg.yaml"), `title: Test\ntheme: ${theme}\nplugins:\n  files:\n    option: ${setting}\n`);
        await build(root, { log: new Logger("ngwg", "silent"), defaultPlugins: { files: path.resolve(import.meta.dir, "..") } });
        const page = await readFile(path.join(root, "public", "index.html"), "utf8");
        const fragment = await readFile(path.join(root, "public", "fragment.html"), "utf8");
        if (compressed) {
          expect(page).not.toContain("\n  <body>");
          expect(fragment).toContain("<!-- marker -->");
          expect(fragment).not.toContain("\n  Static page");
        } else {
          expect(page).toContain("\n  <body>");
          expect(fragment).toContain("\n  Static page");
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
