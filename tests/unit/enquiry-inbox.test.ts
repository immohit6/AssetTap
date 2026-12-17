import { describe, expect, it } from "vitest";
import { ENQUIRY_STATUSES, parseFilter, replyHref } from "@/lib/enquiry-inbox";

describe("enquiry inbox helpers", () => {
  it("shows New by default and for anything unexpected", () => {
    expect(parseFilter(undefined)).toBe("new");
    expect(parseFilter("")).toBe("new");
    expect(parseFilter("<script>")).toBe("new");
    expect(parseFilter("DROP TABLE")).toBe("new");
  });
  it("accepts each real tab", () => {
    for (const s of ENQUIRY_STATUSES) expect(parseFilter(s)).toBe(s);
    expect(parseFilter("all")).toBe("all");
  });
  it("builds a reply link only for a plain address", () => {
    expect(replyHref("dana@example.com")).toBe("mailto:dana@example.com?subject=Your%20Asset%20Tap%20enquiry");
    for (const bad of ["a@b.com\nbcc:x@y.com", "a b@c.com", "a@b.com,c@d.com", "<a@b.com>", "javascript:alert(1)", "a@b", "x".repeat(260) + "@b.com", "a@b.com?bcc=evil@x.com"]) {
      expect(replyHref(bad), bad).toBeNull();
    }
  });
});
