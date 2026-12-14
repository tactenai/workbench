import { describe, expect, it } from "vitest";
import { canCustomize } from "./api.ts";

describe("which agents an admin customizes", () => {
	it("follows t10-agent-control's flag for any agent, Pi Assistant as much as Ti", () => {
		for (const name of ["assistant", "ti", "sales"]) {
			expect(canCustomize({ customizable: true }), name).toBe(true);
			expect(canCustomize({ customizable: false }), name).toBe(false);
			expect(canCustomize({}), name).toBe(false);
		}
	});

	it("never an agent outside t10, which runs its own configuration", () => {
		expect(canCustomize({ customizable: true, external: true })).toBe(false);
	});
});
