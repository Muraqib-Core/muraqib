import { describe, expect, test } from "vitest";
import { declaresSecretVariable, safeImageName } from "../../../src/scan/scanners/docker/docker-shared.js";
import { fingerprintIssue } from "../../../src/orchestrator/baseline.js";

describe("declaresSecretVariable", () => {
  test.each([
    "ARG NPM_TOKEN",
    "ARG API_KEY=abc",
    "ENV DB_PASSWORD=x",
    "ENV PORT=3000 JWT_SECRET=x",
    "ENV SECRET_KEY x y",
    "ENV APIKEY=x",
    "ENV STRIPE_APIKEY=x",
    "ENV AWS_ACCESS_KEY_ID=x",
    "ENV AWS_CREDENTIALS=x",
    "ENV ENCRYPTION_KEY=x",
    "arg github_token",
    "ARG USER PASSWORD",
    "ENV API_KEYS=a,b",
    "ENV API_KEY1=x API_KEY2=y",
    "ENV AUTHKEY=x",
    "ENV ENCRYPTIONKEY=x",
    "ENV SIGNINGKEY=x",
    "ENV PUBLIC_KEY_PASSWORD=x",
  ])("%s", (instruction) => {
    expect(declaresSecretVariable(instruction)).toBe(true);
  });

  test.each([
    "ENV PASSWORD_FILE=/run/secrets/pw",
    "ENV TOKEN_TTL=3600",
    "ENV SECRET_PATH=/run/secrets",
    "ENV SECRET_NAME=db",
    "ENV PUBLIC_KEY=abc",
    "ENV GPG_KEY 7169605F62C751356D054A26A821E680E5FA6305",
    "ENV NODE_GPG_KEYS=a PYTHON_GPG_KEY=b",
    "ENV JWT_PUBLIC_KEY=abc PUBLIC_KEYS=a,b",
    "ENV TOKENIZERS_PARALLELISM=false",
    "ENV MAX_TOKENS=4096 LLM_MAX_OUTPUT_TOKENS=1024",
    "ENV CREDIT_LIMIT=5 CREDITS=1",
    "ENV PASSWORDLESS_LOGIN=1",
    "ENV KEYBOARD=us MONKEY=1",
    "ENV KEYCLOAK_URL=http://auth",
    'ENV NODE_OPTIONS="--title token=1"',
    "ENV GREETING my secret recipe",
    "RUN echo $TOKEN",
    'LABEL token="x"',
  ])("is silent for %s", (instruction) => {
    expect(declaresSecretVariable(instruction)).toBe(false);
  });
});

test.each(["max_", "publickey", "_token", '"\\"', "'"])("a very long name of repeated %j is judged quickly", (part) => {
  const started = performance.now();
  declaresSecretVariable(`ENV ${part.repeat(100_000)}=x`);
  expect(performance.now() - started).toBeLessThan(2000);
});

test("an image name keeps its tag and digest", () => {
  expect(safeImageName("node:latest")).toBe("node:latest");
  expect(safeImageName("node@sha256:ab")).toBe("node@sha256:ab");
  expect(safeImageName("node\u001b[31m")).toBe("node__31m");
});

test("a baseline written with node_latest still matches", () => {
  const issue = { code: "IM-01", severity: "warning" as const, title: "t", tags: [], location: { file: "Dockerfile" } };
  const fingerprint = (image: string): string => fingerprintIssue("/p", "docker-guard", { ...issue, message: `Base image reference ${image} uses an implicit or explicit latest tag.` });
  expect(fingerprint("node:latest")).toBe(fingerprint("node_latest"));
});
