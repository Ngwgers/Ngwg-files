# Image processing

Markdown images and the `cover` and `image` front matter fields resolve relative to the Markdown file. For `source/_posts/trips/lake.md`, this example uses `source/_posts/trips/photos/lake.svg`.

```markdown
---
cover: ./photos/lake.svg
---
```

Local files must stay inside `source_dir`. The parser publishes each image under `/assets/images/` with a content hash and passes the resulting URL to templates. References to the same file share an output, even across posts and inline images. Query strings and fragments stay on the URL. Site paths such as `/images/lake.svg` and remote URLs pass through unchanged.

By default, `sharp` reads image dimensions and preserves the original bytes. Inline images receive `width` and `height` when available. Configure image processing under `plugins.files.option`:

```yaml
plugins:
  files:
    option:
      progressive_image: true
      images:
        resize: { width: 1600, fit: inside }
        widths: [480, 960, 1600]
        sizes: "(max-width: 700px) 100vw, 700px"
        format: webp
        quality: 82
```

`progressive_image` is a boolean that defaults to `false`. When enabled, local JPEG, PNG, and GIF images are re-encoded with progressive or interlaced scans. This applies to primary images and responsive variants. Other formats keep their normal encoding. Re-encoding can change file size and JPEG pixel data; progressive PNGs can be larger. Browser display during download depends on the browser and delivery method.

`images.resize` sets the primary image dimensions. `images.format` accepts `original`, `jpeg`, `png`, `webp` or `avif`, and `images.quality` accepts 1–100. Front matter points to the primary image. `images.widths` generates responsive variants for use with `srcset` and `sizes` on inline images. Unsupported or malformed files pass through when processing is disabled. An explicit processing failure stops the build and reports the source path.
