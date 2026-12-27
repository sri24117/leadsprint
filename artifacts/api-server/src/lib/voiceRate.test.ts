import { describe, expect, it } from "vitest";
import { parseVoiceCostPerMinute, voiceCostPerMinute, VOICE_COST_PER_MINUTE } from "./voiceRate";

describe("per-minute voice rate", () => {
  it("defaults when unset", () => {
    expect(voiceCostPerMinute({})).toBe(VOICE_COST_PER_MINUTE);
    expect(parseVoiceCostPerMinute("  ")).toBeUndefined();
  });

  it("uses the deployment's rate", () => {
    expect(voiceCostPerMinute({ VOICE_COST_PER_MINUTE: "0.185" })).toBe(0.185);
  });

  it("rejects values that are not a positive dollar amount", () => {
    for (const bad of ["abc", "-0.1", "0", "$0.12", "1e-1", "25"]) {
      expect(parseVoiceCostPerMinute(bad)).toBeNull();
      expect(voiceCostPerMinute({ VOICE_COST_PER_MINUTE: bad })).toBe(VOICE_COST_PER_MINUTE);
    }
  });
});
