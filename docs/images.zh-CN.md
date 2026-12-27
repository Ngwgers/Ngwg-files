# 图片处理

Markdown 行内图片以及文首的 `cover`、`image` 字段都相对于 Markdown 文件解析。例如，`source/_posts/trips/lake.md` 中的 `./photos/lake.svg` 指向 `source/_posts/trips/photos/lake.svg`。

```markdown
---
cover: ./photos/lake.svg
---
```

本地文件必须位于 `source_dir` 内。解析器使用内容哈希将图片发布到 `/assets/images/`，并把发布地址传给模板。同一文件在多篇文章或正文中的引用共用一个输出。URL 查询参数和片段会保留。`/images/lake.svg` 这样的站点路径和远程 URL 原样传递。

默认由 `sharp` 读取图片尺寸并保留原始字节。尺寸可用时，行内图片会带有 `width` 和 `height`。在 `plugins.files.option` 下配置图片处理。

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

`progressive_image` 是布尔值，默认 `false`。启用后，JPEG、PNG 和 GIF 输出使用渐进式或交错式扫描，主图和响应式变体都会应用此设置。仅开启该处理选项时，SVG 保留原始字节和扩展名，设置 `images.format: original` 时也保持原样。显式配置缩放、响应式宽度、格式转换或质量可能将 SVG 栅格化。重新编码可能改变文件大小和 JPEG 像素数据，渐进式 PNG 可能更大。浏览器是否在下载过程中显示图片，取决于浏览器和资源传输方式。

`images.resize` 设置主图尺寸。`images.format` 支持 `original`、`jpeg`、`png`、`webp`、`avif`，`images.quality` 范围为 1–100。文首字段指向主图。`images.widths` 生成响应式变体，行内图片通过 `srcset` 和 `sizes` 引用这些变体。

需要编码且未显式指定输出格式时，files 保留识别到的 JPEG、PNG、WebP、AVIF、GIF 和 TIFF 格式。`sharp` 识别出的其余格式，包括需要栅格化的 SVG 和 HEIF，回退为质量 90 的 JPEG。主图和响应式变体均遵循此规则。显式设置的 `images.format` 决定输出格式，`images.quality` 覆盖回退质量。JPEG 输出不保留透明度。

未启用处理时，不支持或损坏的文件保持原样。显式处理失败会终止构建并报告源文件路径。
