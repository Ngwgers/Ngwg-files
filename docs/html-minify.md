# HTML minification

Ngwg-files minifies generated `.html` and `.htm` output by default. This applies to rendered pages and variants, segmented post fragments, and static HTML files copied by the plugin. It reduces runs of markup whitespace while preserving HTML comments, quoted attributes, script and style contents, and text in `pre`, `code`, and `textarea` elements.

Set `html_minify` under the plugin options to `false` to retain the generated whitespace:

```yaml
plugins:
  files:
    option:
      html_minify: false
```

The value must be a boolean. Other output files are copied unchanged. Static HTML files must use UTF-8 when minification is enabled.
