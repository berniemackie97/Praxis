#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot source tool; synchronous Node APIs keep it small.
// Replaces upstream's product name with Praxis in text people read. Run it after every upstream
// merge, before committing. `--check` only lists the files it would change.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  type Catalog,
  carryTranslations,
  isRebrandSource,
  rebrandCatalog,
  rebrandSource,
} from "./lib/rebrand.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const read = (path: string) => NodeFS.readFileSync(NodePath.join(root, path), "utf8");
const write = (path: string, text: string) => NodeFS.writeFileSync(NodePath.join(root, path), text);
const run = (command: string, args: ReadonlyArray<string>, cwd = root) =>
  NodeChildProcess.execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "inherit"],
  });

const tracked = run("git", ["ls-files", "apps", "packages", "scripts"]).trim().split("\n");
const changed = tracked.filter(isRebrandSource).flatMap((path) => {
  const before = read(path);
  const after = rebrandSource(path, before);
  if (after === before) return [];
  if (!check) write(path, after);
  return [path];
});

if (check) {
  const catalogs = tracked.filter((path) => {
    if (!/^apps\/(web|mobile|desktop)\/src\/i18n\/translations\//.test(path)) return false;
    const catalog = JSON.parse(read(path)) as Catalog;
    return JSON.stringify(rebrandCatalog(catalog)) !== JSON.stringify(catalog);
  });
  for (const path of [...changed, ...catalogs]) console.error(path);
  process.exitCode = changed.length + catalogs.length === 0 ? 0 : 1;
} else {
  // Shorter names re-wrap JSX text, which moves the message boundaries the catalogs are keyed on.
  run("vp", ["fmt", "apps", "packages", "scripts"]);
  for (const app of ["apps/web", "apps/mobile", "apps/desktop"]) {
    const directory = `${app}/src/i18n/translations`;
    const locales = NodeFS.readdirSync(NodePath.join(root, directory));
    const load = () =>
      new Map(locales.map((file) => [file, JSON.parse(read(`${directory}/${file}`)) as Catalog]));
    const before = load();
    run(process.execPath, ["node_modules/gt/bin/main.js", "generate"], NodePath.join(root, app));
    const after = load();
    for (const file of locales) {
      if (file === "en.json") continue;
      const carried = carryTranslations({
        oldEnglish: before.get("en.json")!,
        newEnglish: after.get("en.json")!,
        oldLocale: before.get(file)!,
        newLocale: after.get(file)!,
      });
      write(`${directory}/${file}`, `${JSON.stringify(carried, null, 2)}\n`);
    }
  }
  run("vp", ["fmt", "apps"]);
  console.log(`Rebranded ${changed.length} files. Run the tests next.`);
}
