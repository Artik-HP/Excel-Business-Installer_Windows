import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    history: { type: "string" },
    json: { type: "boolean", default: false },
    "min-mib": { type: "string", default: "8" },
    "project-gib": { type: "string", default: "3" },
    "stages-gib": { type: "string", default: "2" },
    "temporary-mib": { type: "string", default: "128" },
  },
});

function limit(option, unit, allowZero = false) {
  const raw = values[option].trim();
  const value = Number(raw);
  if (!raw || !Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    throw new Error("Invalid --" + option + ": " + raw);
  }
  return Math.floor(value * unit);
}

const minimum = limit("min-mib", MiB, true);
const limits = {
  project: limit("project-gib", GiB),
  stages: limit("stages-gib", GiB),
  temporary: limit("temporary-mib", MiB),
};

const bySize = new Map();
const skippedLinks = [];
const errors = [];
const projectRows = {};
const detailRows = {};
const fileCounts = { project: 0, history: 0, hashed: 0 };
let temporary = 0;

const details = new Set(["local-work", "local-work/stages", "local-work/archives", "release", "audit-evidence"]);
const archiveDetails = new Set(["stages", "archives", "release", "qa-profiles"]);
const duplicateRoots = /^(?:local-work\/(?:stages|archives)|node_modules\/electron\/dist|release|release-msi|dist|audit-evidence|test-results|playwright-report|coverage)(?:\/|$)/;
const generatedTemp = /^(?:local-work\/\.tmp-[^/]+|\.tmp-[^/]+|test-results|playwright-report|coverage|installer-evidence)(?:\/|$)/;

function addBytes(rows, key, bytes) {
  rows[key] = (rows[key] ?? 0) + bytes;
}

function inventory(root, scope) {
  const pending = [{ directory: root, relative: "" }];
  const hardLinks = new Set();
  let total = 0;
  let allocated = 0;
  while (pending.length) {
    const { directory, relative } = pending.pop();
    try {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        const name = relative ? relative + "/" + entry.name : entry.name;
        const label = scope + "/" + name;
        if (entry.isSymbolicLink()) {
          skippedLinks.push(label);
        } else if (entry.isDirectory()) {
          pending.push({ directory: file, relative: name });
        } else if (entry.isFile()) {
          try {
            const stat = fs.statSync(file);
            total += stat.size;
            const linked = stat.nlink > 1 ? fs.statSync(file, { bigint: true }) : null;
            const identity = linked?.ino ? linked.dev + ":" + linked.ino : null;
            if (!identity || !hardLinks.has(identity)) {
              allocated += Number.isFinite(stat.blocks) ? stat.blocks * 512 : stat.size;
              if (identity) hardLinks.add(identity);
            }
            fileCounts[scope]++;
            const parts = name.split("/");
            if (scope === "project") {
              addBytes(projectRows, parts[0], stat.size);
              if (generatedTemp.test(name)) temporary += stat.size;
            }
            for (let index = 1; index < parts.length; index++) {
              const parent = parts.slice(0, index).join("/");
              if ((scope === "project" ? details : archiveDetails).has(parent)) {
                addBytes(detailRows, scope + "/" + parent + "/" + parts[index], stat.size);
              }
            }
            const eligible = scope === "project" ? duplicateRoots.test(name) : /^(?:stages|archives|release)(?:\/|$)/.test(name);
            if (eligible && stat.size > 0 && stat.size >= minimum) {
              const candidate = { file, label, mtimeMs: Math.trunc(stat.mtimeMs) };
              if (!bySize.has(stat.size)) bySize.set(stat.size, []);
              bySize.get(stat.size).push(candidate);
            }
          } catch (error) {
            errors.push({ path: label, message: error.message });
          }
        }
      }
    } catch (error) {
      errors.push({ path: scope + "/" + relative, message: error.message });
    }
  }
  return { total, allocated };
}

async function findDuplicates() {
  const result = [];
  for (const [bytes, items] of bySize) {
    if (items.length < 2) continue;
    const hashes = new Map();
    const identities = new Map();
    for (const { file, label, mtimeMs } of items) {
      try {
        const stat = fs.lstatSync(file, { bigint: true });
        if (!stat.isFile() || Number(stat.size) !== bytes || Math.abs(Number(stat.mtimeMs) - mtimeMs) > 1) {
          throw new Error("File changed since inventory");
        }
        const identity = stat.ino ? stat.dev + ":" + stat.ino : label;
        let sha256 = identities.get(identity);
        if (!sha256) {
          const hash = createHash("sha256");
          for await (const chunk of fs.createReadStream(file, { highWaterMark: MiB })) hash.update(chunk);
          const after = fs.lstatSync(file, { bigint: true });
          if (after.ino !== stat.ino || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs) {
            throw new Error("File changed during hashing");
          }
          sha256 = hash.digest("hex");
          identities.set(identity, sha256);
          fileCounts.hashed++;
        }
        if (!hashes.has(sha256)) hashes.set(sha256, []);
        hashes.get(sha256).push({ path: label, identity });
      } catch (error) {
        errors.push({ path: label, message: error.message });
      }
    }
    for (const [sha256, files] of hashes) {
      if (files.length < 2) continue;
      const copies = new Set(files.map(file => file.identity)).size;
      result.push({
        bytes, sha256, paths: files.map(file => file.path).sort(),
        duplicateBytes: (files.length - 1) * bytes,
        separateCopyBytes: (copies - 1) * bytes,
      });
    }
  }
  return result.sort((a, b) => b.duplicateBytes - a.duplicateBytes);
}

let historyRoot;
if (values.history) {
  historyRoot = fs.realpathSync(values.history);
  const relative = path.relative(project, historyRoot);
  const reverse = path.relative(historyRoot, project);
  const outside = value => value === ".." || value.startsWith(".." + path.sep) || path.isAbsolute(value);
  if (!outside(relative) || !outside(reverse)) throw new Error("--history must be a directory separate from the project");
}

const { total: projectBytes, allocated: projectAllocatedBytes } = inventory(project, "project");
const history = historyRoot ? inventory(historyRoot, "history") : null;
const duplicates = await findDuplicates();
const measured = {
  project: projectBytes,
  stages: detailRows["project/local-work/stages"] ?? 0,
  temporary,
};
const warnings = Object.keys(limits)
  .filter(key => measured[key] > limits[key])
  .map(key => ({ category: key, bytes: measured[key], limit: limits[key] }));
const report = {
  project, historyRoot, minimum, projectBytes, projectAllocatedBytes,
  historyBytes: history?.total ?? 0, historyAllocatedBytes: history?.allocated ?? 0, projectRows, detailRows, fileCounts,
  limits, warnings, skippedLinks, errors,
  duplicateBytes: duplicates.reduce((total, group) => total + group.duplicateBytes, 0),
  separateCopyBytes: duplicates.reduce((total, group) => total + group.separateCopyBytes, 0),
  duplicates,
};
if (values.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const fmt = bytes => (bytes / GiB).toFixed(2) + " GiB";
  console.log("Project " + fmt(projectBytes) + " | stages " + fmt(measured.stages) + (history ? " | history " + fmt(history.total) : ""));
  for (const warning of warnings) console.warn("Storage warning: " + warning.category + " uses " + fmt(warning.bytes) + ", limit " + fmt(warning.limit));
  console.log("Exact duplicate paths: " + fmt(report.duplicateBytes) + "; separate copies: " + fmt(report.separateCopyBytes));
  for (const group of duplicates.slice(0, 5)) {
    console.log("  " + fmt(group.duplicateBytes) + " | " + group.paths.length + " paths | " + group.paths[0]);
  }
  if (skippedLinks.length) console.warn("Skipped " + skippedLinks.length + " links and junctions.");
  for (const error of errors) console.error(error.path + ": " + error.message);
}
if (errors.length) process.exitCode = 1;
