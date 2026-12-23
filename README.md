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

## License

[GPL-3.0](LICENSE)
