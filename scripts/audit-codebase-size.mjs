import { execFileSync } from "node:child_process";

// Measure the Git index, including staged changes, without reading the worktree.
function git(args, input) {
  return execFileSync("git", args, { input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

const entries = git(["ls-files", "--stage", "-z"]).split("\0").filter(Boolean).map(record => {
  const separator = record.indexOf("\t");
  const [mode, oid, stage] = record.slice(0, separator).split(" ");
  if (stage !== "0") throw new Error("Resolve unmerged paths before measuring the index");
  return { oid, path: record.slice(separator + 1), mode };
});
const blobs = entries.filter(entry => entry.mode !== "160000");
const ids = [...new Set(blobs.map(entry => entry.oid))];
const sizes = new Map(git(["cat-file", "--batch-check=%(objectname) %(objectsize)"], ids.join("\n") + "\n")
  .trim().split("\n").map(row => {
    const [oid, value] = row.split(" ");
    return [oid, Number(value)];
  }));
const directories = new Map();
const byObject = new Map();
for (const file of blobs) {
  const bytes = sizes.get(file.oid);
  if (!Number.isSafeInteger(bytes)) throw new Error(`Unable to measure ${file.path}`);
  file.bytes = bytes;
  const directory = file.path.includes("/") ? file.path.split("/")[0] : ".";
  if (!directories.has(directory)) directories.set(directory, { files: 0, bytes: 0 });
  const summary = directories.get(directory);
  summary.bytes += bytes;
  summary.files++;
  if (!byObject.has(file.oid)) byObject.set(file.oid, []);
  byObject.get(file.oid).push(file);
}
const duplicates = [...byObject.values()].filter(group => group.length > 1)
  .map(group => ({ bytesPerFile: group[0].bytes, extraBytes: group[0].bytes * (group.length - 1), paths: group.map(file => file.path) }))
  .sort((a, b) => b.extraBytes - a.extraBytes);

console.log(JSON.stringify({
  tracked: { files: blobs.length, bytes: blobs.reduce((bytes, file) => bytes + file.bytes, 0) },
  uniqueBlobBytes: [...sizes.values()].reduce((total, bytes) => total + bytes, 0),
  directories: Object.fromEntries(directories),
  largest: [...blobs].sort((a, b) => b.bytes - a.bytes).slice(0, 10).map(({ path, bytes }) => ({ path, bytes })),
  duplicateGroups: duplicates.length,
  duplicateBytes: duplicates.reduce((total, group) => total + group.extraBytes, 0),
  largestDuplicateGroups: duplicates.slice(0, 10),
  submodules: entries.filter(entry => entry.mode === "160000").map(entry => entry.path),
}, null, 2));
