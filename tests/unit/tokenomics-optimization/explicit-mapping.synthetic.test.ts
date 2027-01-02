import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAgentMapping, mappedRuntimeIds, resolveAgent, validateAgentMapping } from "../../../src/tokenomics/optimization/agent-mapping.js";
import { loadModelNormalization, normalizeModel, validateModelNormalization } from "../../../src/tokenomics/optimization/model-normalization.js";

describe("Phase 2 explicit mapping (synthetic only)", () => {
  it("maps only exact IDs and explicitly combines runtime IDs", () => {
    const mapping = validateAgentMapping({ source: "synthetic source", mappings: [
      { runtimeId: "synthetic-id-a", logicalAgent: "synthetic-agent" },
      { runtimeId: "synthetic-id-b", logicalAgent: "synthetic-agent" },
    ] });
    expect(mapping.source).toBe("synthetic source");
    expect(mappedRuntimeIds(mapping, "synthetic-agent")).toEqual(["synthetic-id-a", "synthetic-id-b"]);
    expect(resolveAgent("synthetic-id-a", mapping)).toEqual({ runtimeId: "synthetic-id-a", logicalAgent: "synthetic-agent", nameSource: "mapping" });
    expect(resolveAgent("Synthetic-id-a", mapping)).toEqual({ runtimeId: "Synthetic-id-a", logicalAgent: "Synthetic-id-a", nameSource: "telemetry" });
    expect(resolveAgent(null, mapping)).toBeNull();
    expect(() => validateAgentMapping({ source: "synthetic", mappings: [mapping.mappings[0], mapping.mappings[0]] })).toThrow(/Duplicate mapping/);
  });
  it("distinguishes explicit aliases, configured canonical names, unmapped and unavailable names", () => {
    const config = validateModelNormalization({ rules: [{ alias: "synthetic-a", canonical: "synthetic-canonical", source: "synthetic source" }] });
    expect(normalizeModel("synthetic-a", config)).toEqual({ original: "synthetic-a", normalized: "synthetic-canonical", recognized: true, status: "normalized" });
    expect(normalizeModel("synthetic-canonical", config)).toEqual({ original: "synthetic-canonical", normalized: "synthetic-canonical", recognized: true, status: "canonical" });
    expect(normalizeModel("synthetic-b")).toEqual({ original: "synthetic-b", normalized: "synthetic-b", recognized: null, status: "unconfigured" });
    for (const cfg of [{ rules: [] }, config]) {
      expect(normalizeModel("synthetic-b", cfg)).toEqual({ original: "synthetic-b", normalized: "synthetic-b", recognized: false, status: "unmapped" });
    }
    expect(normalizeModel(null, config)).toEqual({ original: null, normalized: null, recognized: null, status: "missing" });
    expect(normalizeModel("synthetic-canonical", { rules: [{ alias: "synthetic-canonical", canonical: "synthetic-canonical", source: "synthetic" }] }).status).toBe("canonical");
    expect(normalizeModel("synthetic-canonical", { rules: [...config.rules, { alias: "synthetic-canonical", canonical: "other-canonical", source: "synthetic" }] }).normalized).toBe("other-canonical");
    expect(() => validateModelNormalization({ rules: [config.rules[0], config.rules[0]] })).toThrow(/Duplicate model alias/);
  });
  it("rejects duplicate JSON keys in configuration files", () => {
    const dir = mkdtempSync(join(tmpdir(), "synthetic-mapping-"));
    try {
      const agent = join(dir, "agent.json");
      const model = join(dir, "model.json");
      writeFileSync(agent, "{\"source\":\"a\",\"source\":\"b\",\"mappings\":[]}");
      writeFileSync(model, "{\"rules\":[],\"rules\":[]}");
      expect(() => loadAgentMapping(agent)).toThrow(/Duplicate JSON key/);
      expect(() => loadModelNormalization(model)).toThrow(/Duplicate JSON key/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
