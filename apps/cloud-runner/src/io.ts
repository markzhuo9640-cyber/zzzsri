/** Shared IO helpers for the runner CLIs. */
import * as fs from "node:fs";
import * as path from "node:path";
import type { DigestFile, HistoryFile, LatestSnapshot } from "@flight-hunter/core";

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export function writeJson(file: string, value: unknown): number {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(value);
  fs.writeFileSync(file, text, "utf8");
  return Buffer.byteLength(text, "utf8");
}

export interface PrevData {
  snapshot: LatestSnapshot | null;
  history: HistoryFile | null;
  digests: Map<string, DigestFile>;
}

/** Load previous gh-pages data restored into .prev/ by the workflow. */
export function loadPrev(prevDir: string): PrevData {
  const snapshot = readJson<LatestSnapshot>(path.join(prevDir, "latest.json"));
  const history = readJson<HistoryFile>(path.join(prevDir, "history_30d.json"));
  const digests = new Map<string, DigestFile>();
  if (fs.existsSync(prevDir)) {
    for (const name of fs.readdirSync(prevDir)) {
      if (/^digest_\d{4}-\d{2}-\d{2}\.json$/.test(name)) {
        const d = readJson<DigestFile>(path.join(prevDir, name));
        if (d) digests.set(name, d);
      }
    }
  }
  return { snapshot, history, digests };
}

export function emptyHistory(updatedAt: string): HistoryFile {
  return { schemaVersion: 1, updatedAt, routes: {} };
}

export function parseCliArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[key] = next;
        i++;
      } else {
        out[key] = "true";
      }
    }
  }
  return out;
}