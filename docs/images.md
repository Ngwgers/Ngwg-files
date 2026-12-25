# Image processing

Markdown images and the `cover` and `image` front matter fields resolve relative to the Markdown file. For `source/_posts/trips/lake.md`, this example uses `source/_posts/trips/photos/lake.svg`.

```markdown
---
cover: ./photos/lake.svg
---
```

Local files must stay inside `source_dir`. The parser publishes each image under `/assets/images/` with a content hash and passes the resulting URL to templates. References to the same file share an output, even across posts and inline images. Query strings and fragments stay on the URL. Site paths such as `/images/lake.svg` and remote URLs pass through unchanged.

By default `sharp` reads image dimensions and preserves the original bytes. Inline images receive `width` and `height` when available. Configure optional processing under `plugins.files.option.images`.

```yaml
images:
  resize: { width: 1600, fit: inside }
  widths: [480, 960, 1600]
  sizes: "(max-width: 700px) 100vw, 700px"
  format: webp
  quality: 82
```

`resize` sets the primary image dimensions. `format` accepts `original`, `jpeg`, `png`, `webp` or `avif`, and `quality` accepts 1–100. Front matter points to the primary image. `widths` generates responsive variants for use with `srcset` and `sizes` on inline images. Unsupported or malformed files pass through when processing is disabled. An explicit processing failure stops the build and reports the source path.
