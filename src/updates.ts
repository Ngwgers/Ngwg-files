import { stat } from "node:fs/promises";
import { Pool } from "./pool.ts";

interface Source {
  kind: string;
  relPath: string;
  path: string;
  meta: Record<string, unknown>;
}

// Incremental builds reuse unchanged sources, including their inferred dates.
const inferred = new WeakSet<Source>();

async function gitUpdates(dir: string, pending: Map<string, Source>) {
  try {
    const proc = Bun.spawn([
      "git", "log", "--relative", "--no-renames", "--name-status", "-z",
      "--format=%cI", "--", ".",
    ], { cwd: dir, stdout: "pipe", stderr: "ignore" });
    const output = await new Response(proc.stdout).text();
    if (await proc.exited !== 0) return;

    // Newest first. With renames disabled each status consumes exactly one
    // NUL-delimited path. An addition starts a new history for that path.
    const fields = output.split("\0");
    const seen = new Set<string>();
    let date = "";
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i].trim();
      if (!field) continue;
      if (field.length > 1) {
        date = field;
        continue;
      }
      const name = fields[++i];
      const source = pending.get(name);
      if (!source || seen.has(name)) continue;
      seen.add(name);
      if (field === "M" && date) {
        source.meta.updated = date;
        inferred.add(source);
        pending.delete(name);
      }
    }
  } catch {
    // Git is optional. Leave unresolved paths for the mtime fallback.
  }
}

export async function detectUpdates(dir: string, sources: Source[], options: {
  update_from_git?: boolean;
  update_from_mtime?: boolean;
}) {
  const pending = new Map<string, Source>();
  for (const source of sources) {
    if (source.kind === "asset") continue;
    if (inferred.delete(source)) delete source.meta.updated;
    if (source.meta.updated == null) pending.set(source.relPath, source);
  }
  if (pending.size && options.update_from_git === true) await gitUpdates(dir, pending);
  if (options.update_from_mtime !== true) return;
  await new Pool().run([...pending.values()], async (source) => {
    const info = await stat(source.path).catch(() => undefined);
    if (!info) return;
    source.meta.updated = info.mtime.toISOString();
    inferred.add(source);
  });
}
