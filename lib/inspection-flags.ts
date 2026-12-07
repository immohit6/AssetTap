/** Plain-English names for the review items an inspection can raise. They are advice for a manager, never a penalty. */
export const FLAG_LABEL: Record<string, { title: string; help: string }> = {
  too_fast: { title: "Finished very quickly", help: "Less than about three seconds per answer." },
  identical_answers: { title: "Same answers again", help: "The answers match the last two times this person did this inspection." },
  burst: { title: "Several in a row", help: "Three or more inspections finished by one person within five minutes." },
  retrospective: { title: "Finished long after starting", help: "More than an hour passed between starting and finishing." },
  missing_evidence: { title: "Failed with no photo", help: "A failed inspection with no photo of the problem." },
  reused_photo: { title: "Photo looks reused", help: "A photo matches an earlier one, or looks the same as a photo of a different item." },
};
export const flagTitle = (kind: string) => FLAG_LABEL[kind]?.title ?? "Needs a look";
