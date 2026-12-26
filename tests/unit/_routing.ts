import { routingFor } from "@/lib/notifications/streams";

/** All three addresses set, for tests that are not about addressing. */
export const TEST_ROUTING = routingFor({
  senders: {
    staff: { email: "alerts@example.test", name: "Alerts" },
    admin: { email: "admin@example.test", name: "Admin" },
    billing: { email: "billing@example.test", name: "Billing" },
    promotion: { email: "news@example.test", name: "News" },
  },
  support: "help@example.test", sales: "sales@example.test",
});
