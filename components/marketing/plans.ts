// Draft commercial proposals only. Never use these display amounts as charge amounts.
export const plans = [
  { id: "starter", name: "Starter", monthlyAud: 29, annualAud: 278.40, summary: "For smaller teams and shared equipment stations.", assets: 15, features: ["One facility", "QR collection and return", "Shared kiosk", "Equipment history"] },
  { id: "professional", name: "Professional", monthlyAud: 59, annualAud: 566.40, summary: "For growing teams with more shared equipment.", assets: 75, features: ["One facility", "Everything in Starter", "Shift handovers (planned)", "Overdue emails (planned)"] },
  { id: "business", name: "Business", monthlyAud: 149, annualAud: 1430.40, summary: "For organisations managing several locations.", assets: 250, features: ["Multiple facilities (planned)", "Organisation-wide reporting (planned)", "Everything in Professional", "Priority support (proposed)"] },
] as const;
export type MarketingPlanId = typeof plans[number]["id"];
export type BillingInterval = "monthly" | "annual";
