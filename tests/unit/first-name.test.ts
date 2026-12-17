import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstName } from "@/lib/first-name";

describe("staff greeting uses the first name only", () => {
  it("takes the first word", () => {
    expect(firstName("Alex Demo")).toBe("Alex");
    expect(firstName("  Mohit   Kumar Sharma ")).toBe("Mohit");
    expect(firstName("Priya")).toBe("Priya");
  });
  it("never shows an empty greeting", () => {
    for (const v of ["", "   ", null, undefined]) expect(firstName(v)).toBe("there");
  });
  it("both the phone page and the shared tablet greet with it, and neither shows the full name any more", () => {
    const phone = readFileSync("components/AssetFlow.tsx", "utf8");
    const tablet = readFileSync("components/KioskFlow.tsx", "utf8");
    expect(phone).toContain("Hi {firstName(lookup.staff_name)}");
    expect(tablet).toContain("Hi {firstName(data.staff_name)}");
    expect(phone).not.toContain("Hi {lookup.staff_name}");
    expect(tablet).not.toContain("Hi {data.staff_name}");
  });
});
