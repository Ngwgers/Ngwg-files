# Theme browser assets

Ngwg-files bundles browser JS/TS and CSS entries declared in `theme.yaml`. Imports resolve from the theme's dependencies. Other theme and source assets retain their paths.

```yaml
asset_build:
  minify: true
  entries:
    /assets/app.js: client/app.ts
    /assets/app.css: client/app.css
```

Templates reference the declared output URLs. JS entries emit ES modules; use `<script type="module">`. CSS imports and referenced assets are included by Bun's browser bundler. Source entries must resolve inside the theme; output URLs must be files under `/assets/`.

Outputs cannot overwrite page or unrelated static files. A theme entry compiled to its own asset path replaces that source copy. Bundling failures abort publication and preserve the previous site. Dynamic imports remain in the entry bundle; there is no shared chunk or fingerprint manifest contract. Referenced resources follow Bun browser bundler behavior, including inline data URLs; no stable binary fingerprint contract is provided.

## `deployAssets()`

Bundle the theme entries and deploy unclaimed asset tasks inside the build's staging directory.

```ts
async function deployAssets(
  ctx: PluginContext,
  env: DeployEnv,
  tasks: { outPath: string; copy?: { content: Uint8Array } }[],
): Promise<void> {
  /*private field*/
}
```
