import { describe, expect, it } from "vitest";
import { pickFacility } from "@/lib/facility-select";

const A = { id: "11111111-1111-4111-8111-111111111111" };
const B = { id: "22222222-2222-4222-8222-222222222222" };
describe("which facility a manager works in", () => {
  it("uses the cookie only when it names a facility the person can see", () => {
    expect(pickFacility([A, B], B.id)).toBe(B);
    expect(pickFacility([A, B], B.id.toUpperCase())).toBe(B);
  });
  it("falls back to the first when the cookie is missing, unknown, someone else's, or not an id", () => {
    expect(pickFacility([A, B], undefined)).toBe(A);
    expect(pickFacility([A], B.id)).toBe(A);                       // a facility they cannot see is ignored
    for (const bad of ["", "not-a-uuid", "' or 1=1 --", "../../etc/passwd", A.id + "x"]) expect(pickFacility([A, B], bad)).toBe(A);
  });
  it("returns nothing when there are no facilities", () => { expect(pickFacility([], B.id)).toBeUndefined(); });
});
