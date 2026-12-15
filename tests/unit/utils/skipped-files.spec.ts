import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildAgentReport } from "../../../src/agent/run-audit-for-agent.js";
import { AGENT_REPORT_SCHEMA_VERSION } from "../../../src/agent/types.js";
import { createAuditReport } from "../../../src/cli/audit-report.js";
import { formatJson, formatText } from "../../../src/cli/formatters.js";
import type { AuditReport } from "../../../src/cli/types.js";
import { collectAuditResults } from "../../../src/orchestrator/collect-results.js";
import { scanProjectFiles } from "../../../src/utils/file-scanner.js";
import { collectSkippedFiles, formatSkippedLine, recordSkippedFile } from "../../../src/utils/skipped-files.js";
import { canSymlink } from "../symlink-support.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../agent-v2/support.js";

const OVER_ONE_MEGABYTE = 1_000_001;
const LONG_LINE = 2500;
const SKIPPED_ONE = 1;
const SKIPPED_TWO = 2;
const SKIPPED_THREE = 3;
const SKIPPED_FOUR = 4;
const UTF16_LE_BOM = Buffer.from("fffe", "hex");
const UTF8_BOM = Buffer.from("efbbbf", "hex");
/** "ex" followed by NUL and two control bytes: not text. */
const BINARY_BYTES = Buffer.from("65780001" + "02", "hex");

const emptyReport: AuditReport = {
  timestamp: 0,
  projectRoot: "/p",
  summary: { total: 0, critical: 0, error: 0, warning: 0, info: 0 },
  modules: {},
};

let root: string;

beforeEach(() => {
  root = makeTmpProject("skipped-files-");
  writeProjectFile(root, "package.json", '{"name":"x","version":"1.0.0"}\n');
});

afterEach(() => {
  removeProject(root);
});

/** A project with one file of each skipped kind, plus one readable file. */
function writeSkippableFiles(): void {
  writeProjectFile(root, "src/ok.ts", "export const ok = 1;\n");
  writeProjectFile(root, "src/huge.ts", `export const big = "${"x".repeat(OVER_ONE_MEGABYTE)}";\n`);
  writeProjectFile(root, "src/long.ts", `export const long = "${"y".repeat(LONG_LINE)}";\n`);
  fs.writeFileSync(path.join(root, "src/utf16.ts"), Buffer.concat([UTF16_LE_BOM, Buffer.from("export const a = 1;\n", "utf16le")]));
  fs.writeFileSync(path.join(root, "src/binary.ts"), BINARY_BYTES);
}

describe("the skipped-files ledger", () => {
  it("records nothing outside an audit", () => {
    expect(() => recordSkippedFile("/p/a.ts", "tooLarge")).not.toThrow();
  });

  it("counts a file once however many guards skip it", async () => {
    const { skipped } = await collectSkippedFiles(async () => {
      recordSkippedFile("/p/a.ts", "tooLarge");
      recordSkippedFile("/p/a.ts", "tooLarge");
      recordSkippedFile("/p/b.ts", "unreadable");
    });
    expect(skipped).toEqual({ files: SKIPPED_TWO, reasons: { tooLarge: SKIPPED_ONE, unreadable: SKIPPED_ONE } });
  });

  it("keeps the first reason recorded for a file", async () => {
    const { skipped } = await collectSkippedFiles(async () => {
      recordSkippedFile("/p/a.ts", "longLine");
      recordSkippedFile("/p/a.ts", "tooLarge");
    });
    expect(skipped).toEqual({ files: SKIPPED_ONE, reasons: { longLine: SKIPPED_ONE } });
  });

  it("counts a Windows path and its POSIX spelling as one file", async () => {
    const { skipped } = await collectSkippedFiles(async () => {
      recordSkippedFile("C:\\proj\\src\\big.ts", "tooLarge");
      recordSkippedFile("C:/proj/src/big.ts", "tooLarge");
      recordSkippedFile("C:\\proj\\src\\other.ts", "tooLarge");
    });
    expect(skipped).toEqual({ files: SKIPPED_TWO, reasons: { tooLarge: SKIPPED_TWO } });
  });

  it("reports undefined when nothing was skipped", async () => {
    const { skipped } = await collectSkippedFiles(async () => undefined);
    expect(skipped).toBeUndefined();
  });

  it("keeps the ledgers of concurrent audits apart", async () => {
    const [first, second] = await Promise.all([
      collectSkippedFiles(async () => {
        await Promise.resolve();
        recordSkippedFile("/p/a.ts", "tooLarge");
      }),
      collectSkippedFiles(async () => {
        recordSkippedFile("/p/b.ts", "unreadable");
        recordSkippedFile("/p/c.ts", "unreadable");
      }),
    ]);
    expect(first.skipped).toEqual({ files: SKIPPED_ONE, reasons: { tooLarge: SKIPPED_ONE } });
    expect(second.skipped).toEqual({ files: SKIPPED_TWO, reasons: { unreadable: SKIPPED_TWO } });
  });
});

describe("formatSkippedLine", () => {
  it("prints nothing when no file was skipped", () => {
    expect(formatSkippedLine(undefined)).toBeUndefined();
    expect(formatSkippedLine({ files: 0, reasons: {} })).toBeUndefined();
  });

  it("lists each reason with its count, in a fixed order", () => {
    expect(formatSkippedLine({ files: SKIPPED_THREE, reasons: { unreadable: SKIPPED_ONE, tooLarge: SKIPPED_TWO } })).toBe(
      "3 file(s) skipped (over 1 MB: 2, unreadable: 1)"
    );
  });
});

describe("what the file scanner skips", () => {
  it("records a file over 1 MB, a line over 2000 characters, UTF-16 and binary content, and keeps the readable file", async () => {
    writeSkippableFiles();

    const { value: files, skipped } = await collectSkippedFiles(async () => scanProjectFiles(root, ["ts"]));

    expect(files.map((file) => file.relativePath)).toEqual(["src/ok.ts"]);
    expect(skipped).toEqual({ files: SKIPPED_FOUR, reasons: { tooLarge: SKIPPED_ONE, longLine: SKIPPED_ONE, undecodable: SKIPPED_TWO } });
  });

  it("records an unreadable file", async () => {
    if (!canSymlink) return;
    writeProjectFile(root, "src/ok.ts", "export const ok = 1;\n");
    fs.symlinkSync(path.join(root, "missing-target.ts"), path.join(root, "src/broken.ts"));

    const { skipped } = await collectSkippedFiles(async () => scanProjectFiles(root, ["ts"]));

    expect(skipped).toEqual({ files: SKIPPED_ONE, reasons: { unreadable: SKIPPED_ONE } });
  });

  it("does not count files that are skipped on purpose (generated banner, source map)", async () => {
    writeProjectFile(root, "src/ok.ts", "export const ok = 1;\n");
    writeProjectFile(root, "src/gen.ts", "// @generated by a tool\nexport const g = 1;\n");
    writeProjectFile(root, "src/mapped.ts", "export const m = 1;\n//# sourceMappingURL=mapped.js.map\n");

    const { value: files, skipped } = await collectSkippedFiles(async () => scanProjectFiles(root, ["ts"]));

    expect(files.map((file) => file.relativePath)).toEqual(["src/ok.ts"]);
    expect(skipped).toBeUndefined();
  });

  it("counts a file once although several guards scan it", async () => {
    writeSkippableFiles();

    const { skipped } = await collectSkippedFiles(async () => {
      scanProjectFiles(root, ["ts"]);
      scanProjectFiles(root, ["ts", "js"], { includeTests: true });
      scanProjectFiles(root, ["ts"]);
    });

    expect(skipped?.files).toBe(SKIPPED_FOUR);
  });

  it("still reads a UTF-8 file that starts with a byte-order mark", async () => {
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/bom.ts"), Buffer.concat([UTF8_BOM, Buffer.from("export const a = 1;\n")]));

    const { value: files, skipped } = await collectSkippedFiles(async () => scanProjectFiles(root, ["ts"]));

    expect(files).toHaveLength(SKIPPED_ONE);
    expect(skipped).toBeUndefined();
  });
});

describe("reporting what was skipped", () => {
  it("collectAuditResults returns the summary, and undefined for a clean project", async () => {
    writeSkippableFiles();
    const withSkips = await collectAuditResults({ projectRoot: root, modules: ["dead-code"] });
    expect(withSkips.skipped?.files).toBe(SKIPPED_FOUR);

    const clean = makeTmpProject("skipped-clean-");
    try {
      writeProjectFile(clean, "package.json", '{"name":"x","version":"1.0.0"}\n');
      writeProjectFile(clean, "src/ok.ts", "export const ok = 1;\n");
      expect((await collectAuditResults({ projectRoot: clean, modules: ["dead-code"] })).skipped).toBeUndefined();
    } finally {
      removeProject(clean);
    }
  });

  it("the audit report and its JSON carry `skipped` only when something was skipped", async () => {
    writeSkippableFiles();
    const options = { projectRoot: root, format: "json" as const, verbose: false, failOnWarning: false, modules: ["dead-code"] };

    const report = await createAuditReport(options);

    expect(report.skipped?.files).toBe(SKIPPED_FOUR);
    expect((JSON.parse(formatJson(report)) as AuditReport).skipped?.reasons.tooLarge).toBe(SKIPPED_ONE);
    expect("skipped" in emptyReport).toBe(false);
  });

  it("the text report prints one line only when files were skipped", () => {
    expect(formatText(emptyReport)).not.toContain("skipped");
    expect(formatText({ ...emptyReport, skipped: { files: 0, reasons: {} } })).not.toContain("skipped");
    expect(formatText({ ...emptyReport, skipped: { files: SKIPPED_TWO, reasons: { tooLarge: SKIPPED_TWO } } })).toContain(
      "2 file(s) skipped (over 1 MB: 2)"
    );
  });

  it("the agent report is schema 1.2 and carries `skipped` only when something was skipped", () => {
    expect(AGENT_REPORT_SCHEMA_VERSION).toBe("1.2");
    const withSkips = buildAgentReport("/p", [], {}, null, undefined, { files: SKIPPED_ONE, reasons: { unreadable: SKIPPED_ONE } });
    expect(withSkips).toMatchObject({ schemaVersion: "1.2", skipped: { files: SKIPPED_ONE, reasons: { unreadable: SKIPPED_ONE } } });
    expect("skipped" in buildAgentReport("/p", [])).toBe(false);
  });
});
