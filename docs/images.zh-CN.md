# 图片处理

本地行内图片始终限制在 source 目录内，并复制到内容寻址路径。默认保持原始字节不变，使用 `sharp` 读取尺寸；可用时渲染图片会包含 `width` 和 `height`。

在 `plugins.files.option.images` 中启用处理：

```yaml
images:
  resize: { width: 1600, fit: inside }
  widths: [480, 960, 1600]
  sizes: "(max-width: 700px) 100vw, 700px"
  format: webp
  quality: 82
```

`resize` 创建主图片，`widths` 创建响应式变体，`format` 支持 `original`、`jpeg`、`png`、`webp`、`avif`，`quality` 范围为 1–100。主题会在渲染的 `<img>` 中获得 `srcset` 和 `sizes`。未启用处理时，不支持或损坏的图片保持原样；显式处理失败会带源文件路径终止构建。
