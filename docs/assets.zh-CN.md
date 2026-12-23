# 主题浏览器资源

Ngwg-files 打包 `theme.yaml` 声明的浏览器 JS/TS 与 CSS 入口。模块从主题依赖中解析；其他主题与源资源保留原路径。

```yaml
asset_build:
  minify: true
  entries:
    /assets/app.js: client/app.ts
    /assets/app.css: client/app.css
```

模板引用声明的输出 URL。JS 输出为 ES module，使用 `<script type="module">`。Bun 浏览器打包器处理 CSS 导入及资源引用。源入口必须位于主题内，输出文件必须位于 `/assets/`。

输出不能覆盖页面或无关静态文件。主题入口编译到自身资源路径时会替换该源文件副本。打包失败会中止发布并保留原站点。动态导入保留在入口 bundle 中；尚无共享 chunk 与指纹清单契约。引用资源遵循 Bun 浏览器打包器行为，包括内联 data URL；不提供稳定的二进制资源指纹契约。

## `deployAssets()`

打包主题入口，并把未认领的资源任务部署到构建暂存目录。

```ts
async function deployAssets(
  ctx: PluginContext,
  env: DeployEnv,
  tasks: { outPath: string; copy?: { content: Uint8Array } }[],
): Promise<void> {
  /*private field*/
}
```
