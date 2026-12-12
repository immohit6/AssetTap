# Design system

Live reference: `/design-system` (not indexed by search; every block in every state). Add a block there before using it on a screen.

## Colour (already in `app/globals.css`)
| Token | Value | Use |
| --- | --- | --- |
| brand-600 | #007A70 | Primary buttons, links, focus ring |
| brand-700 | #00655D | Hover, brand text |
| brand-900 | #122B45 | Dark brand: current-page text, headings on tinted panels |
| brand-100 / 50 | #DDF4EF / #E5F4F2 | Current-page tint, calm panels |
| page background | brand-paper = #F8FBFC | Every page |
| ink / muted | brand-900 / brand-muted | Text (at least 4.5:1 on white) |

Status colours (success, warning, danger, info, neutral) come only from `components/ui/tones.ts`. **Colour never carries meaning alone**: every status has words, current navigation also has weight, underline and `aria-current`.

## Type and spacing
Body 16 px or larger. Headings 30/24/18 px. Spacing steps 4, 8, 12, 16, 24, 32. Radius 12 px for cards, 8 px for controls.

## Touch and focus
Controls are at least 44 px tall (`.btn`, `.field`, menu links). Focus is a 3 px teal ring on every interactive element. Reduced-motion is respected.

## Navigation (Stage 10)
Manager menu = seven groups: Today, Equipment, People, Inspections and tasks, Reports and records, Facility, Account (`lib/manage-nav.ts`, `components/ManageNav.tsx`). Side column from 1024 px; a Menu button below that. People see only what their permissions allow. Job-only users see a short "My work" menu.

## Rules
1. Reuse a block from `components/ui` before writing markup.
2. Plain language, Australian English, no developer terms.
3. Every list has an empty state, every fetch a loading state, every form an error state.
4. Never remove a security or safety step to save a tap.

## Public and commercial screens

Public, account, manager, owner and staff screens use the same tokens in `app/globals.css`. The main headers share ink blue, with a white wordmark and sea-glass mark. Use the paper background, white cards and teal actions. Use the message tones above for operational status. Workspace navigation uses extra-bold white group labels on ink blue and a sea-glass highlight on the current link.

The public website and customer entry screens use slate-blue highlights and blue actions with the same ink-blue header. Use these colours for links, buttons, focus, icons and selected controls on those screens. Use neutral or blue-grey settings for product photography.

The shift timetable is a preview of nominal local times. Use explicit text for overlaps, overnight shifts and unsaved edits. Staff collection confirmations use the deadline returned by the server, formatted in the facility's time zone. Pricing and plan versions use explicit labels for billing mode, release state, draft and published values.
