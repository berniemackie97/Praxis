// oxlint-disable effecttsgo/node-builtin-import -- runs the repository check as a plain child process.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { PRAXIS_MARK_PATH } from "./praxis-mark.ts";
import { carryTranslations, rebrandSource, rebrandText, rebrandTranslation } from "./rebrand.ts";

describe("rebrandText", () => {
  it("renames the product and leaves other products and wire names alone", () => {
    expect(rebrandText("T3 Code's T3 Connect opens T3 threads")).toBe(
      "Praxis's Praxis Connect opens Praxis threads",
    );
    for (const kept of [
      "Link T3 Chat",
      "T3-Mode-Limit",
      "[!T3-INSIGHT-1]",
      "-Namespace T3 -PassThru",
      "An unofficial fork based on the T3 Code source code",
    ]) {
      expect(rebrandText(kept)).toBe(kept);
    }
  });

  it("renames compounds in translations", () => {
    expect(rebrandTranslation("T3-Code-Server, T3-Thread, T3-Chat")).toBe(
      "Praxis-Server, Praxis-Thread, T3-Chat",
    );
  });

  it("sends users to our releases instead of upstream's npm package", () => {
    expect(rebrandText("Use `npx t3@latest` if `t3` is missing")).toBe(
      "Use https://github.com/berniemackie97/Praxis/releases if `t3` is missing",
    );
  });
});

describe("rebrandSource", () => {
  it("changes what is read, never comments or identifiers", () => {
    const source =
      '// T3 Code note\nconst T3Mark = <p title="T3 Code">T3 Code {`on ${host} T3`}</p>;\n';
    expect(rebrandSource("a.tsx", source)).toBe(
      '// T3 Code note\nconst T3Mark = <p title="Praxis">Praxis {`on ${host} Praxis`}</p>;\n',
    );
  });
});

describe("the mark", () => {
  it("replaces upstream's path in SVG and Android vectors", () => {
    for (const separator of [" ", ","]) {
      const upstream = `M33.4509${separator}93V47.56H15.5309V37ZM86.7253${separator}93.96C82.8 93.96 78 93.4 86.7253${separator}93.96Z`;
      expect(rebrandSource("a.svg", `<path d="${upstream}"/>`)).toBe(
        `<path d="${PRAXIS_MARK_PATH}"/>`,
      );
    }
  });
});

describe("the repository", () => {
  it("holds no upstream product name or mark that people read", () => {
    const check = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.resolve(import.meta.dirname, "../rebrand.ts"), "--check"],
      { encoding: "utf8" },
    );
    expect(check.stderr, "run `node scripts/rebrand.ts`").toBe("");
    expect(check.status).toBe(0);
  });
});

describe("carryTranslations", () => {
  it("keeps a translation and its variables when rewording moves its key", () => {
    const variable = { i: 1, v: "v" };
    expect(
      carryTranslations({
        oldEnglish: { old: ["Restart T3 Code on ", variable, "."], same: ["On ", variable] },
        newEnglish: { new: ["Restart Praxis", " on ", variable, "."], same: ["On ", variable] },
        oldLocale: { old: ["T3 Code auf ", variable, " neu starten."], same: ["Auf ", variable] },
        newLocale: { new: ["Restart Praxis", " on ", variable, "."], same: ["Auf ", variable] },
      }),
    ).toEqual({
      new: ["Praxis auf ", variable, " neu starten."],
      same: ["Auf ", variable],
    });
  });
});
