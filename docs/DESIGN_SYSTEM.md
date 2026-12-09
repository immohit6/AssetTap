# Design system

Live reference: `/design-system` (not indexed by search; every block in every state). Add a block there before using it on a screen.

## Colour (already in `app/globals.css`)
| Token | Value | Use |
| --- | --- | --- |
| brand-600 | #0F766E | Primary buttons, links, focus ring |
| brand-700 | #0B5F58 | Hover, brand text |
| brand-900 | #0A3D39 | Dark brand: current-page text, headings on tinted panels |
| brand-100 / 50 | #D3F3EE / #EFFAF8 | Current-page tint, calm panels |
| page background | slate-50 = #F8FAFC | Every page |
| ink / muted | slate-900 / slate-700 | Text (at least 4.5:1 on white) |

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

Public marketing and public account frames share the ink-blue and sea-glass tokens in `app/public-brand.css`. Use the public palette when a visitor follows a website action into registration or sign-in. Staff and manager pages continue to use their shared operational components.

The shift timetable is a preview of nominal local times. Use explicit text for overlaps, overnight shifts and unsaved edits. Staff collection confirmations use the deadline returned by the server, formatted in the facility's time zone. Pricing and plan versions use explicit labels for billing mode, release state, draft and published values.
