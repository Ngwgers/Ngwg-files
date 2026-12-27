# HTML 压缩

Ngwg-files 默认压缩生成的 `.html` 和 `.htm` 文件。范围包括渲染页面及其变体、分段文章片段，以及插件复制的静态 HTML 文件。压缩会收拢标记之间的空白，同时保留 HTML 注释、带引号的属性、脚本和样式内容，以及 `pre`、`code` 和 `textarea` 中的文本。

在插件选项中将 `html_minify` 设为 `false`，即可保留生成文件中的空白：

```yaml
plugins:
  files:
    option:
      html_minify: false
```

该值必须为布尔值。其他输出文件保持原样。启用压缩时，静态 HTML 文件必须使用 UTF-8 编码。
