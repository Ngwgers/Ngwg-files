# Image processing

Markdown images and the `cover` and `image` front matter fields resolve relative to the Markdown file. For `source/_posts/trips/lake.md`, this example uses `source/_posts/trips/photos/lake.svg`.

```markdown
---
cover: ./photos/lake.svg
---
```

Local files must stay inside `source_dir`. The parser publishes each image under `/assets/images/` with a content hash and passes the resulting URL to templates. References to the same file share an output, even across posts and inline images. Query strings and fragments stay on the URL. Site paths such as `/images/lake.svg` and remote URLs pass through unchanged.

By default, `sharp` reads image dimensions and preserves the original bytes. Inline images receive `width` and `height` when available. Configure image processing under `plugins.files.option`.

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

`progressive_image` is a boolean that defaults to `false`. When enabled, JPEG, PNG and GIF outputs use progressive or interlaced scans. This applies to primary images and responsive variants. SVG files retain their original bytes and extension when this is the only processing option, including with `images.format: original`. Explicit resizing, responsive widths, format conversion or quality settings can rasterize SVG files. Re-encoding can change file size and JPEG pixel data. Progressive PNGs can be larger. Browser display during download depends on the browser and delivery method.

`images.resize` sets the primary image dimensions. `images.format` accepts `original`, `jpeg`, `png`, `webp` or `avif`, and `images.quality` accepts 1–100. Front matter points to the primary image. `images.widths` generates responsive variants for use with `srcset` and `sizes` on inline images.

When encoding without an explicit output format, files retains recognized JPEG, PNG, WebP, AVIF, GIF and TIFF formats. Other formats detected by `sharp`, including SVG being rasterized and HEIF, fall back to JPEG at quality 90. The fallback applies to primary images and responsive variants. An explicit `images.format` selects the output format, and `images.quality` overrides the fallback quality. JPEG output discards transparency.

Unsupported or malformed files pass through when processing is disabled. An explicit processing failure stops the build and reports the source path.
