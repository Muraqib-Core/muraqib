// Runs the real advisory function against the fake Gemini server (see ../fake-gemini.mjs).
import { generateFindingsAdvisory } from "../../../src/ai/advisor.js";
import type { AuditIssue } from "../../../src/core/types.js";

const finding = { code: "SEC", severity: "error", title: "Secret", message: "AWS key in server.ts", source: "secrets", tags: ["security"] } as unknown as AuditIssue;
const out = await generateFindingsAdvisory([finding], {});
console.log("RESULT:", JSON.stringify(out));
