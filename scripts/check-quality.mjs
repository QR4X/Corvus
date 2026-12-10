import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const MAX_COMMENTS = 5;
const MAX_EXPLICIT_ANY = 6;
const failures = [];

function walkTs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTs(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function checkDocPointers(mdRelPath, pattern) {
  const full = path.join(ROOT, mdRelPath);
  if (!fs.existsSync(full)) {
    failures.push(`Missing required documentation file: ${mdRelPath}`);
    return;
  }
  const text = fs.readFileSync(full, "utf8");
  for (const match of text.matchAll(pattern)) {
    const target = match[1];
    const resolved = path.resolve(path.dirname(full), target);
    const fromRoot = path.resolve(ROOT, target);
    if (!fs.existsSync(resolved) && !fs.existsSync(fromRoot)) {
      failures.push(`Broken doc reference in ${mdRelPath}: ${target}`);
    }
  }
}

checkDocPointers("AGENTS.md", /`(docs\/[A-Za-z0-9._/-]+)`/g);
checkDocPointers("docs/ARCHITECTURE.md", /\]\((adr\/[A-Za-z0-9._/-]+)\)/g);

const tsFiles = walkTs(path.join(ROOT, "src"));
let commentLines = 0;
let explicitAny = 0;

for (const file of tsFiles) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  for (const line of lines) {
    if (/^\s*\/\//.test(line)) commentLines++;
    if (/\bany\b/.test(line)) explicitAny++;
  }
}

if (commentLines > MAX_COMMENTS) {
  failures.push(`Line comments in src/ grew to ${commentLines} (ratchet max: ${MAX_COMMENTS}).`);
}
if (explicitAny > MAX_EXPLICIT_ANY) {
  failures.push(`Explicit 'any' occurrences in src/ grew to ${explicitAny} (ratchet max: ${MAX_EXPLICIT_ANY}).`);
}

if (failures.length > 0) {
  for (const msg of failures) console.error(`[check-quality] FAIL: ${msg}`);
  process.exit(1);
}

console.log(
  `[check-quality] OK (${tsFiles.length} src files, ${commentLines}/${MAX_COMMENTS} comments, ${explicitAny}/${MAX_EXPLICIT_ANY} any, docs links valid)`
);
