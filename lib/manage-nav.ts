/** The manager menu, grouped into at most seven headings. One pure function so it can be tested: nobody loses a link, and nobody sees a link they cannot use. */
export interface NavItem { href: string; label: string }
export interface NavGroup { id: string; label: string; items: NavItem[] }
export interface NavInput { can: (permission: string) => boolean; facilityCount: number }

export function buildNav({ can, facilityCount }: NavInput): NavGroup[] {
  if (!can("view")) {
    // Job workers (no board access) get a short menu.
    return [{ id: "work", label: "My work", items: [{ href: "/manage/jobs", label: "Jobs" }, ...(can("manage_jobs") ? [{ href: "/manage/maintenance", label: "Inspections" }] : []), { href: "/manage/account/security", label: "Account security" }] }];
  }
  const groups: NavGroup[] = [
    { id: "today", label: "Today", items: [
      { href: "/manage", label: "Live board" }, { href: "/manage/jobs", label: "Jobs" },
      { href: "/manage/readiness", label: "Shift readiness" }, { href: "/manage/handover", label: "Shift handover" } ] },
    { id: "equipment", label: "Equipment", items: [
      { href: "/manage/assets", label: "Assets" },
      ...(can("manage_allocation") ? [{ href: "/manage/equipment", label: "Equipment allocation" }] : []),
      { href: "/manage/quarantine", label: "Quarantine" }, { href: "/manage/kiosks", label: "Tablets" } ] },
    { id: "people", label: "People", items: [
      { href: "/manage/staff", label: "Staff" },
      ...(can("manage_guests") ? [{ href: "/manage/guests", label: "Guests" }] : []),
      ...(can("manage_members") || can("manage_facility_team") ? [{ href: "/manage/team", label: "Team" }] : []) ] },
    { id: "checks", label: "Inspections and tasks", items: [
      { href: "/manage/maintenance", label: "Inspections" }, { href: "/manage/tasks", label: "Tasks" }, { href: "/manage/templates", label: "Forms and templates" } ] },
    { id: "records", label: "Reports and records", items: [
      { href: "/manage/reports", label: "Reports" }, { href: "/manage/history", label: "History" }, { href: "/manage/audit", label: "Admin log" } ] },
    { id: "facility", label: "Facility", items: [
      ...(facilityCount > 1 ? [{ href: "/manage/overview", label: "All facilities" }] : []),
      ...(can("manage_facilities") || facilityCount > 1 ? [{ href: "/manage/facilities", label: "Facilities" }] : []),
      { href: "/manage/settings", label: "Settings" } ] },
    { id: "account", label: "Account", items: [
      { href: "/manage/welcome", label: "Getting started" }, { href: "/manage/account/security", label: "Account security" },
      ...(can("manage_billing") ? [{ href: "/manage/billing", label: "Plan" }] : []) ] },
  ];
  return groups.filter((g) => g.items.length > 0);
}
