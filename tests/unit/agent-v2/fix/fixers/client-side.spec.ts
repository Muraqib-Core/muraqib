import { afterEach, describe, expect, test } from "vitest";
import { clientSideEvidence, clientSideReason } from "../../../../../src/agent-v2/fix/fixers/client-side.js";
import { SecretsToEnvFixer } from "../../../../../src/agent-v2/fix/fixers/secrets-to-env.js";
import { createPlan } from "../../../../../src/agent-v2/planner.js";
import { runFixSession } from "../../../../../src/agent-v2/fix/session.js";
import { DEFAULT_FIXERS } from "../../../../../src/agent-v2/fix/registry.js";
import { makeTmpProject, removeProject, writeProjectFile } from "../../support.js";

// Assembled at run time so no secret-looking literal is committed.
const KEY = ["sk", "live", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("_");
const GH = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(removeProject));

const CONST = `const apiKey = "${KEY}";\n`;

describe("clientSideEvidence (table)", () => {
  const client: ReadonlyArray<readonly [string, string, string]> = [
    ["a React component", "src/Pay.tsx", `import React from "react";\n${CONST}export const Pay = () => <b>{apiKey}</b>;\n`],
    ["a .jsx file", "src/Pay.jsx", CONST],
    ["a use client file", "src/app/pay.ts", `"use client";\n${CONST}`],
    ["a use client file after a comment", "src/app/pay.ts", `// header\n/* more */\n'use client'\n${CONST}`],
    ["a file in frontend/", "frontend/src/api.ts", CONST],
    ["a file in client/", "packages/client/api.ts", CONST],
    ["a file in web/", "apps/web/lib/pay.ts", CONST],
    ["a file in public/", "public/js/pay.js", CONST],
    ["a file in mobile/", "mobile/api.ts", CONST],
    ["a file in ios/", "ios/Pay.ts", CONST],
    ["a file in android/", "android/Pay.ts", CONST],
    ["a file in www/", "www/pay.js", CONST],
    ["a file in app-native/", "app-native/pay.ts", CONST],
    ["a Vue script", "src/composables/usePay.ts", `import { ref } from "vue";\n${CONST}`],
    ["a Vue SFC", "src/Pay.vue", CONST],
    ["a Svelte file", "src/Pay.svelte", CONST],
    ["a React Native screen", "src/screens/Pay.ts", `import { View } from 'react-native';\n${CONST}`],
    ["an Expo module", "src/pay.ts", `import * as Secure from "expo-secure-store";\n${CONST}`],
    ["an Angular service", "src/app/pay.service.ts", `import { Injectable } from '@angular/core';\n${CONST}`],
    ["a Preact file", "src/pay.ts", `const x = require("preact/hooks");\n${CONST}`],
    ["a Solid file", "src/pay.ts", `import { createSignal } from "solid-js";\n${CONST}`],
    ["a file using localStorage", "src/pay.ts", `${CONST}localStorage.setItem("k", apiKey);\n`],
    ["a file using window", "src/pay.ts", `${CONST}window.location.href = "/";\n`],
    ["a file using document", "src/pay.ts", `${CONST}document.title = "x";\n`],
    ["a file reading import.meta.env", "src/pay.ts", `${CONST}const base = import.meta.env.VITE_URL;\n`],
    ["Windows separators in a client folder", "frontend\\src\\api.ts", CONST],
    ["Windows separators, nested", "apps\\web\\lib\\pay.ts", CONST],
    ["upper-case folder", "Frontend/src/api.ts", CONST],
  ];
  test.each(client)("%s is client-side", (_name, file, source) => {
    expect(clientSideEvidence(file, source), file).toBeDefined();
  });

  const server: ReadonlyArray<readonly [string, string, string]> = [
    ["an Express route file", "src/routes/pay.ts", `import express from "express";\nconst router = express.Router();\n${CONST}router.get("/", (_req, res) => res.json({}));\n`],
    ["a Node script", "scripts/seed.ts", `import { readFileSync } from "node:fs";\n${CONST}`],
    ["a backend service with a known-format token", "src/services/github.ts", `export const token = "${GH}";\n`],
    ["a config file", "src/config.ts", CONST],
    ["a Nest controller", "src/pay/pay.controller.ts", `import { Controller } from "@nestjs/common";\n${CONST}`],
    ["a file named like a client in its name only", "src/client-ip.ts", CONST],
    ["a word in a comment or a string is not a use", "src/server.ts", `// the document. window.\nconst msg = "open the window. then document.";\n${CONST}`],
    ["a package that only starts with react", "src/pay.ts", `import x from "reactive-lib";\n${CONST}`],
    ["a directive in the middle of the file", "src/pay.ts", `${CONST}const s = "use client";\n`],
  ];
  test.each(server)("%s stays fixable", (_name, file, source) => {
    expect(clientSideEvidence(file, source), file).toBeUndefined();
  });

  test("the reason gives the right advice and never contains a value", () => {
    const reason = clientSideReason("frontend/src/api.ts", CONST) ?? "";
    expect(reason).toContain("process.env is not defined there");
    expect(reason).toContain("Move the call behind a server or API route");
    expect(reason).toContain("rotate this key");
    expect(reason).not.toContain(KEY);
    expect(clientSideReason("src/config.ts", CONST)).toBeUndefined();
  });
});

describe("the fixer keeps client-side secrets manual and fixes backend ones", () => {
  function project(files: Record<string, string>): string {
    const root = makeTmpProject("agent-v2-client-");
    roots.push(root);
    writeProjectFile(root, "package.json", JSON.stringify({ name: "c", version: "1.0.0" }));
    for (const [file, text] of Object.entries(files)) writeProjectFile(root, file, text);
    return root;
  }

  const files = {
    "src/routes/pay.ts": `import express from "express";\nexport const router = express.Router();\nexport const stripeKey = "${KEY}";\n`,
    "src/services/github.ts": `export const githubToken = "${GH}";\n`,
    "src/components/Pay.tsx": `import React from "react";\nexport const stripeKey = "${KEY}";\nexport const Pay = () => <b />;\n`,
    "frontend/src/api.ts": `export const stripeKey = "${KEY}";\n`,
    "src/app/pay.ts": `"use client";\nexport const stripeKey = "${KEY}";\n`,
    "src/screens/Pay.ts": `import { View } from "react-native";\nexport const stripeKey = "${KEY}";\nexport const v = View;\n`,
  };

  test("plan: client files are manual with the advice on why:, server files stay auto-fixable", async () => {
    const root = project(files);
    const plan = await createPlan({ projectRoot: root });
    const secrets = plan.steps.filter((s) => s.module === "secret-guard");
    const by = (file: string) => secrets.find((s) => s.file === file);
    for (const file of ["src/components/Pay.tsx", "frontend/src/api.ts", "src/app/pay.ts", "src/screens/Pay.ts"]) {
      expect(by(file)?.fixClass, file).toBe("manual");
      const why = by(file)?.reasons.join(" ") ?? "";
      expect(why).toContain("client-side code");
      expect(why).toContain("rotate this key");
      expect(why).not.toContain(KEY);
    }
    expect(by("src/routes/pay.ts")?.fixClass).toBe("hardcoded-secret");
    expect(by("src/services/github.ts")?.fixClass).toBe("hardcoded-secret");
  });

  test("fix: only the backend secrets are moved; no process.env is written into client code and .env.example never names them", async () => {
    const root = project(files);
    const result = await runFixSession({ projectRoot: root, mode: "propose", fixers: DEFAULT_FIXERS });
    const edited = result.outcomes.flatMap((o) => o.fix.edits.map((e) => e.file));
    expect(edited).toContain("src/routes/pay.ts");
    expect(edited).toContain("src/services/github.ts");
    for (const client of ["src/components/Pay.tsx", "frontend/src/api.ts", "src/app/pay.ts", "src/screens/Pay.ts"]) expect(edited, client).not.toContain(client);
    const env = result.outcomes.flatMap((o) => o.fix.edits).filter((e) => e.file === ".env.example").map((e) => e.content).join("\n");
    expect(env).toContain("STRIPE_KEY");
    expect(env).toContain("GITHUB_TOKEN");
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  test("propose gives the reason too, if a step reaches it by another way (Windows-style file name)", () => {
    const root = project(files);
    const step = { rank: 1, issueId: "i", module: "secret-guard", code: "SECRET_API_KEY", severity: "warning" as const, title: "t", fixClass: "hardcoded-secret" as const, autoFixable: true, file: "frontend\\src\\api.ts", line: 1, reasons: [] };
    const [result] = new SecretsToEnvFixer().propose([step], { projectRoot: root, choices: new Map() });
    expect(result?.kind).toBe("skip");
    if (result?.kind === "skip") expect(result.reason).toContain("client-side code");
  });

  test("a client-side Bearer template is manual too", () => {
    const root = project({ "frontend/src/h.ts": `export const headers = { Authorization: "Bearer ${GH}" };\n` });
    const step = { rank: 1, issueId: "i", module: "secret-guard", code: "SECRET_API_KEY", severity: "warning" as const, title: "t", fixClass: "hardcoded-secret" as const, autoFixable: true, file: "frontend/src/h.ts", line: 1, reasons: [] };
    const [result] = new SecretsToEnvFixer().propose([step], { projectRoot: root, choices: new Map() });
    expect(result?.kind).toBe("skip");
  });
});
