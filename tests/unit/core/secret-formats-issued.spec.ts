import { describe, expect, test } from "vitest";
import { findSecrets } from "../../../src/core/secret-detector.js";
import { redactSecretsInText } from "../../../src/ai/safe-metadata.js";

/** Bodies are built at run time, so this file holds nothing that looks like a key. */
const mixed = (length: number): string => "a1B2c3D4".repeat(32).slice(0, length);
/** Letters of both cases and no digit, as in a Hugging Face token. */
const letters = (length: number): string => "qWeRtYuIoP".repeat(32).slice(0, length);
const hex = (length: number): string => "a1b2c3d4".repeat(32).slice(0, length);

const ISSUED: ReadonlyArray<readonly [string, string]> = [
  ["Stripe restricted key", "rk_live_" + mixed(32)],
  ["npm access token", "npm_" + mixed(36)],
  ["GitLab personal access token", "glpat-" + mixed(20)],
  ["SendGrid API key", "SG." + mixed(22) + "." + mixed(43)],
  ["Hugging Face token", "hf_" + letters(34)],
  ["Groq API key", "gsk_" + mixed(52)],
  ["Shopify token", "shpat_" + hex(32)],
  ["DigitalOcean token", "dop_v1_" + hex(64)],
  ["Supabase access token", "sbp_" + hex(40)],
  ["Linear API key", "lin_api_" + mixed(40)],
  ["PyPI upload token", "pypi-AgEIcHlwaS5vcmc" + mixed(60)],
  ["Slack webhook URL", "https://hooks.slack.com/services/T" + "0A1B2C3D4/B" + "0A1B2C3D4/" + mixed(24)],
  ["Discord webhook URL", "https://discord.com/api/webhooks/" + "123456789012345678/" + mixed(68)],
  ["Azure storage account key", "AccountKey=" + mixed(86) + "=="],
];

describe("issued credential formats", () => {
  test.each(ISSUED)("%s is found, blocks a commit and is redacted", (description, value) => {
    const found = findSecrets(`const x = "${value}";`);
    expect(found.map((match) => [match.description, match.blocking])).toContainEqual([description, true]);
    expect(JSON.stringify(found)).not.toContain(value);
    expect(redactSecretsInText(`see ${value} here`)).not.toContain(value);
  });

  test.each([
    ["no digit", "glpat-" + letters(20)],
    ["an underscore at the end", "glpat-" + mixed(19) + "_"],
    ["only digits after an underscore", "glpat-" + mixed(14) + "_12345"],
  ])("a GitLab token with %s is reported", (_name, value) => {
    expect(findSecrets(`const x = "${value}";`, { ignorePlaceholders: true })).toHaveLength(1);
  });

  test("a filled-in Discord webhook does not block a commit", () => {
    const value = "https://discord.com/api/webhooks/" + "1".repeat(18) + "/" + "x".repeat(68);
    expect(findSecrets(`const x = "${value}";`, { ignorePlaceholders: true }).filter((match) => match.blocking)).toEqual([]);
  });

  test("a webhook with real ids is reported even when its token starts like the documented one", () => {
    const value = "https://hooks.slack.com/services/T0A1B2C3D4/B0A1B2C3D4/" + "XX" + mixed(22);
    expect(findSecrets(`const x = "${value}";`, { ignorePlaceholders: true })).toHaveLength(1);
  });

  test.each([
    "npm_config_registry_of_the_workspace_root_folder",
    "hf_" + "computeAttentionScoresForEveryLayerInTheModel",
    "hf_convertAttentionLayersV2ForEachModel",
    "npm_" + "x".repeat(36),
    "AccountKey=" + "0".repeat(86) + "==",
    // The published key of the Azure Cosmos DB emulator.
    "AccountKey=" + "C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==",
    "https://hooks.slack.com/services/T0A1B2C3D4/B0A1B2C3D4/" + "x".repeat(24),
    "glpat-" + "x".repeat(20),
    "SG.your.key",
    "https://hooks.slack.com/services/YOUR/WEBHOOK/URL",
    "https://hooks.slack.com/services/T00000000/B00000000/" + "X".repeat(24),
    "https://hooks.slack.com/services/T00000000/B00000000/" + "x".repeat(24),
  ])("%s is not reported", (value) => {
    expect(findSecrets(`const x = "${value}";`, { ignorePlaceholders: true })).toEqual([]);
  });
});
