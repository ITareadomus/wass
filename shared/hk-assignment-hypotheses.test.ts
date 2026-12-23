import { describe, expect, it } from "vitest";
import { HK_CONSTRAINT_PRESETS } from "./hk-constraint-settings";
import { hkRouteHypothesisVariants } from "./hk-assignment-hypotheses";

describe("hkRouteHypothesisVariants", () => {
  it("parte dalla gerarchia scelta e propone varianti con un vincolo davanti", () => {
    const variants = hkRouteHypothesisVariants({ ...HK_CONSTRAINT_PRESETS.balanced });
    expect(variants[0]?.id).toBe("gerarchia");
    expect(variants.length).toBeGreaterThan(1);
    expect(variants.some((variant) => variant.id === "distanza")).toBe(true);
    expect(variants.find((variant) => variant.id === "distanza")?.settings.constraintOrder[0]).toBe("travel");
  });
});
