// Packs the project as hisaab.zip with a top-level hisaab/ folder, leaving out
// node_modules, .eve, .output, .env.local (and every other .env file except
// .env.example), .git, local data folders and any existing zip.
//
//   npm run zip && unzip -l hisaab.zip
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "hisaab.zip");
const EXCLUDE_DIRS = new Set(["node_modules", ".eve", ".output", ".git", ".nitro", ".vercel", "dist", ".next"]);
const excludeFile = (name: string) =>
  name.endsWith(".zip") || name.endsWith(".bundle") || (name.startsWith(".env") && name !== ".env.example") || name === ".DS_Store";
const excludeDir = (name: string) => EXCLUDE_DIRS.has(name) || name.startsWith(".data");

const stage = mkdtempSync(join(tmpdir(), "hisaab-zip-"));
const target = join(stage, "hisaab");

function copy(dir: string) {
  for (const name of readdirSync(dir)) {
    const src = join(dir, name);
    const isDir = statSync(src).isDirectory();
    if (isDir ? excludeDir(name) : excludeFile(name)) continue;
    if (isDir) copy(src);
    else cpSync(src, join(target, relative(root, src)), { recursive: false });
  }
}

copy(root);
if (existsSync(out)) rmSync(out);
execFileSync("zip", ["-qr", out, "hisaab"], { cwd: stage, stdio: "inherit" });
rmSync(stage, { recursive: true, force: true });
console.log(`wrote ${out}`);
