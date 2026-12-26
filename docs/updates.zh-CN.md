# 内容更新时间

两项检测默认均为 `false`，可在 `ngwg.yaml` 中单独或同时启用。

```yaml
plugins:
  files:
    option:
      detect:
        update_from_git: true
        update_from_mtime: true
```

文章和普通页面优先使用 Front Matter 中的 `updated`。在数据处理阶段，files 优先从 Git 补全缺失的更新时间，再按配置回退到源文件修改时间。两者均不可用时，`updated` 保持未设置。检测不影响 `date` 和发布排序。

启用 Git 检测且存在缺失日期时，每次构建对源目录执行一次本地 `git log`，按当前路径读取最近一次修改的提交者时间。首次添加和单纯重命名不计为更新。浅克隆可能缺少所需历史。未提交的改动不会覆盖已有的 Git 时间。CI 环境中的文件修改时间可能是检出时间。

SEO 插件将 `updated` 用于 Atom 条目和 Sitemap 的 `lastmod`。文章缺少更新时间时回退到 `date`，普通页面缺少更新时间时省略 `lastmod`。
