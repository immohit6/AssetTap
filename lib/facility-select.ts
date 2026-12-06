/** Which facility a manager is working in. The cookie only ever *chooses among* facilities the database already lets them see. */
export const ACTIVE_FACILITY_COOKIE = "at_facility";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The facility named by the cookie if it is in the list the person can see, otherwise the first one (oldest). Never trusts the cookie. */
export function pickFacility<T extends { id: string }>(visible: T[], cookieValue: string | undefined): T | undefined {
  if (cookieValue && UUID.test(cookieValue)) {
    const match = visible.find((f) => f.id.toLowerCase() === cookieValue.toLowerCase());
    if (match) return match;
  }
  return visible[0];
}
