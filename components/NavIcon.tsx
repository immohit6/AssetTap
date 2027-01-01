/** Simple line icons for the workspace menu, one per link. Decorative: every link also has its words. */
const PATHS: Record<string, string> = {
  "/manage": "M4 5h7v6H4zM13 5h7v3h-7zM13 10h7v9h-7zM4 13h7v6H4z",
  "/manage/jobs": "M9 6V4h6v2M4 7h16v12H4zM4 12h16",
  "/manage/readiness": "M20 6 9 17l-5-5",
  "/manage/handover": "M4 12h12M12 6l6 6-6 6",
  "/manage/assets": "M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10",
  "/manage/equipment": "M4 6h16M4 12h10M4 18h6",
  "/manage/quarantine": "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z",
  "/manage/kiosks": "M6 3h12v18H6zM11 18h2",
  "/manage/staff": "M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "/manage/guests": "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0",
  "/manage/team": "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M21 19a6 6 0 0 0-4-5.6",
  "/manage/maintenance": "M9 4h6v3H9zM6 6h12v15H6zM9 13l2 2 4-4",
  "/manage/tasks": "M5 7h14M5 12h14M5 17h9",
  "/manage/templates": "M7 3h7l4 4v14H7zM14 3v4h4",
  "/manage/reports": "M5 20V10M12 20V4M19 20v-7",
  "/manage/history": "M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  "/manage/audit": "M6 4h12v16H6zM9 8h6M9 12h6M9 16h4",
  "/manage/overview": "M3 21h18M5 21V8l7-4 7 4v13M9 21v-5h6v5",
  "/manage/facilities": "M4 21V5h10v16M14 9h6v12M7 9h3M7 13h3",
  "/manage/settings": "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4",
  "/manage/welcome": "M5 12l5 5L20 7",
  "/manage/account/security": "M6 11h12v9H6zM8 11V7a4 4 0 0 1 8 0v4",
  "/manage/billing": "M3 7h18v10H3zM3 11h18",
};
const FALLBACK = "M5 12h14M12 5v14";

export function NavIcon({ href }: { href: string }) {
  const d = PATHS[href] ?? (href.startsWith("/manage/reports/") ? PATHS["/manage/reports"] : FALLBACK);
  return (
    <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d={d} />
    </svg>
  );
}
