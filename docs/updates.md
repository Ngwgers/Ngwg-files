# Content update dates

Both detection options default to `false`. Enable either or both in `ngwg.yaml`.

```yaml
plugins:
  files:
    option:
      detect:
        update_from_git: true
        update_from_mtime: true
```

For posts and pages, an explicit front matter `updated` takes priority. During data processing, files fills missing dates from Git first, then from the source file's modification time if enabled. If neither provides a date, `updated` stays unset. Detection leaves `date` and publication order unchanged.

Git detection runs one local `git log` for the source directory per build when dates are missing. It uses the committer timestamp of the latest modification at each current path. Initial additions and renames alone do not count as updates. Shallow checkouts may lack the required history. Uncommitted changes do not override a Git date. File modification times can reflect checkout time in CI.

The SEO plugin uses `updated` for Atom entries and sitemap `lastmod`. Posts fall back to `date`. Pages without an update date omit `lastmod`.
