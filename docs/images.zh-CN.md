# 图片处理

Markdown 行内图片和文首的 `cover`、`image` 字段都以 Markdown 文件所在目录为基准。以下示例写在 `source/_posts/trips/lake.md` 中时，对应的图片是 `source/_posts/trips/photos/lake.svg`。

```markdown
---
cover: ./photos/lake.svg
---
```

本地文件必须位于 `source_dir` 内。解析器给文件名加上内容哈希，将图片发布到 `/assets/images/`，并把发布地址传给模板。多篇文章、头图和正文引用同一文件时共用一份输出。URL 的查询参数和片段会保留。`/images/lake.svg` 这样的站点路径和远程 URL 原样传递。

默认使用 `sharp` 读取图片尺寸，保留原始文件内容。行内图片在尺寸已知时带有 `width` 和 `height`。可在 `plugins.files.option.images` 下配置图片处理。

```yaml
images:
  resize: { width: 1600, fit: inside }
  widths: [480, 960, 1600]
  sizes: "(max-width: 700px) 100vw, 700px"
  format: webp
  quality: 82
```

`resize` 设置主图尺寸。`format` 支持 `original`、`jpeg`、`png`、`webp`、`avif`，`quality` 范围为 1–100。文首字段指向处理后的主图。`widths` 生成响应式变体，行内图片通过 `srcset` 和 `sizes` 引用这些变体。未启用处理时，不支持或损坏的图片保持原样。显式处理失败会终止构建并报告源文件路径。
