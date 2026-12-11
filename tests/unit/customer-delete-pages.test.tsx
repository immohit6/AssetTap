import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requirePlatform, deleteBlockedReason, rpc } = vi.hoisted(() => ({
  requirePlatform: vi.fn(),
  deleteBlockedReason: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/platform", () => ({
  requirePlatform,
  platformCan: (me: { role: string }, permission: string) => me.role === permission,
  platformWhen: () => "11 Dec 2026",
}));
vi.mock("@/app/platform/(console)/organisations/[org]/actions", () => ({
  addNoteAction: vi.fn(),
  endOverrideAction: vi.fn(),
  setOverrideAction: vi.fn(),
}));
vi.mock("@/app/platform/(console)/organisations/[org]/delete-action", () => ({
  deleteBlockedReason,
  deleteCustomerAction: vi.fn(),
}));

import CustomersPage from "@/app/platform/(console)/customers/page";
import OrganisationPage from "@/app/platform/(console)/organisations/[org]/page";

const org = "5556a27c-6224-4ff5-adc2-5bcb8e25e642";
const renderOrganisation = async () => renderToStaticMarkup(await OrganisationPage({
  params: Promise.resolve({ org }),
  searchParams: Promise.resolve({}),
}));

describe("customer deletion owner-console pages", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    requirePlatform.mockResolvedValue({ supabase: { rpc }, me: { role: "owner" } });
    rpc.mockImplementation(async (functionName: string) => ({
      data: functionName === "platform_org_detail"
        ? { name: "Banksia Test Pilot", assets: 1, staff: 1, billing: null, facilities: [], overrides: [], notes: [] }
        : [],
    }));
  });

  it("shows the deletion button to an eligible platform owner", async () => {
    expect(await renderOrganisation()).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>Delete customer<\/button>/);
    expect(deleteBlockedReason).toHaveBeenCalledWith(org);
  });

  it("shows the subscription block without a deletion button", async () => {
    deleteBlockedReason.mockResolvedValue("This customer has a live subscription. Cancel it first.");
    const markup = await renderOrganisation();
    expect(markup).toContain("This customer has a live subscription. Cancel it first.");
    expect(markup).not.toContain('aria-haspopup="dialog"');
  });

  it("hides the deletion section and skips the lookup for a non-owner", async () => {
    requirePlatform.mockResolvedValue({ supabase: { rpc }, me: { role: "support" } });
    expect(await renderOrganisation()).not.toContain("Delete customer");
    expect(deleteBlockedReason).not.toHaveBeenCalled();
  });

  it("shows the deletion result even if the customer list fails to reload", async () => {
    rpc.mockResolvedValue({ data: null, error: true });
    const markup = renderToStaticMarkup(await CustomersPage({
      searchParams: Promise.resolve({ ok: "Customer deleted." }),
    }));
    expect(markup).toContain("Customer deleted.");
    expect(markup).toContain("Could not load customers.");
  });
});
