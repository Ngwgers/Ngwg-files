# Ngwg Files

Ngwg Files is the official parser and deployer plugin. It renders Markdown, processes frontmatter, templates and assets, and supports long-post segmentation, TeX, Mermaid, tabs, alerts, and local image extraction.

The entry point is `src/index.ts`; the manifest is `ngwg-plugin.yaml`. The plugin uses npm packages installed by Bun when required.

## Configuration

```yaml
plugins:
  files:
    option:
      chunk_size: 4000
      segment_threshold: 8000
      markdown:
        tex:
          enabled: false
          backend: katex
```

`chunk_size` controls segment size; a negative value disables segmentation. `segment_threshold` controls when segmentation starts. TeX is disabled unless `markdown.tex.enabled` is true; `mathjax` selects MathJax, otherwise KaTeX is used.

See the [plugin protocol](https://github.com/Ngwgers/Ngwg-docs/blob/main/plugin-protocol.md) and [theme/content contract](https://github.com/Ngwgers/Ngwg-docs/blob/main/theme-development.md).

## Markdown extensions

Helper plugins can add markdown-it extensions without replacing the parser. Export a plugin function from an `ngwg-helper-v1` unit under a `markdown-it:` key:

```ts
const callouts = (md: MarkdownIt) => md.use(myMarkdownItPlugin);

export default {
  helpers: [{
    name: "callout-helper",
    version: "1.0.0",
    helpers: { "markdown-it:callouts": callouts },
  }],
};
```

Ngwg-files registers these functions after built-in Markdown plugins and before heading anchors, in lexical key order. Distinct extension sets use isolated cached renderers; without extensions, default rendering is unchanged.

## Image metadata

Referenced local PNG, GIF, BMP, WebP (VP8X), and JPEG files keep their content-addressed URL and are copied unchanged. When a supported image contains valid dimensions, the parser adds `width` and `height` attributes to the rendered `<img>` and exposes the values on the derived asset's `meta`. Optional resize, responsive widths, `srcset`, format conversion, and quality settings are documented in [image processing](docs/images.md). Remote-image fetching is never performed.

## License

[GPL-3.0](LICENSE)
