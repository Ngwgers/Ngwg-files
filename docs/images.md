# Image processing

Local inline images remain inside the source directory boundary and are copied to content-addressed paths. The default keeps bytes unchanged and reads dimensions with `sharp`; rendered images receive `width` and `height` when available.

Enable optional processing in `plugins.files.option.images`:

```yaml
images:
  resize: { width: 1600, fit: inside }
  widths: [480, 960, 1600]
  sizes: "(max-width: 700px) 100vw, 700px"
  format: webp
  quality: 82
```

`resize` creates the primary image, `widths` creates responsive variants, `format` selects `original`, `jpeg`, `png`, `webp`, or `avif`, and `quality` accepts 1–100. The theme receives `srcset` and `sizes` on rendered `<img>` elements. Unsupported or malformed images remain unchanged when processing is disabled; explicit processing errors stop the build with the source path.
