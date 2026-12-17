# UI component guide

| Component | File | Use | Notes |
| --- | --- | --- | --- |
| Button, LinkButton | `components/ui/Button.tsx` | Actions and link-actions | Variants: primary (one per screen), secondary, danger (irreversible, explained first). 44 px minimum |
| Field | `components/ui/Field.tsx` | Label, hint, error for any input | Error and hint are linked with `aria-describedby`; `aria-invalid` set |
| Alert | `components/ui/Alert.tsx` | Messages | Danger is `role="alert"`, others `role="status"` |
| Badge, StatusBadge | `components/ui/Badge.tsx`, `components/StatusBadge.tsx` | Short status | Always words, never colour alone |
| Card, PageHeader | `components/ui/Card.tsx` | Grouping and page titles | |
| EmptyState, Skeleton | `components/ui/States.tsx` | No data, loading | Empty states say what to do next |
| ManageNav | `components/ManageNav.tsx` | Manager menu | Takes groups from `buildNav` |
| SubmitButton | `components/SubmitButton.tsx` | Form submit with pending text | Prevents double submit |
| Notice (operator) | `app/platform/(console)/Notice.tsx` | Result of an owner action | Text is escaped and capped |
| PrintButton, ReportRange | `components/` | Reports | Print-to-PDF, CSV, date presets |
