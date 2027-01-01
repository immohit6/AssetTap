import type { Metadata } from "next";
import { BrandWordmark } from "@/components/BrandWordmark";
import { Alert, Badge, Button, Card, EmptyState, Field, LinkButton, PageHeader, Skeleton, type Tone } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";
import { ManageNav } from "@/components/ManageNav";
import { buildNav } from "@/lib/manage-nav";

export const metadata: Metadata = { title: "Design system", robots: { index: false, follow: false } };

const TONES: Tone[] = ["neutral", "info", "success", "warning", "danger"];
const SWATCHES = [
  ["brand-600", "bg-brand-600"], ["brand-700", "bg-brand-700"], ["brand-900", "bg-brand-900"], ["brand-100", "bg-brand-100"],
  ["slate-900 ink", "bg-slate-900"], ["slate-700 muted text", "bg-slate-700"], ["slate-300 border", "bg-slate-300"], ["slate-50 page", "bg-slate-50"],
] as const;

export default function DesignSystem() {
  return (
    <main id="main" className="mx-auto max-w-4xl space-y-8 px-4 py-8">
      <BrandWordmark href="/" />
      <PageHeader title="Design system" intro="Every building block used in the Asset Tap app, in every state. If a screen needs something that is not here, add it here first." />

      <Card title="Colour">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {SWATCHES.map(([name, cls]) => (
            <li key={name}><div className={`h-12 rounded-lg border border-slate-300 ${cls}`} aria-hidden="true" /><p className="mt-1 text-sm text-slate-700">{name}</p></li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-slate-700">Rules: text on white is slate-900 or slate-700 (at least 4.5:1). Colour never carries meaning alone: every status has words. Focus is a 3 px teal ring.</p>
      </Card>

      <Card title="Type and spacing">
        <p className="text-3xl font-extrabold">Heading one</p>
        <p className="text-2xl font-bold">Heading two</p>
        <p className="text-lg font-semibold">Section title</p>
        <p>Body text is 16 px or larger so it reads on a phone held at arm&apos;s length.</p>
        <p className="text-sm text-slate-700">Small text is for hints and captions only.</p>
        <p className="mt-2 text-sm text-slate-700">Touch targets are at least 44 px tall. Spacing steps: 4, 8, 12, 16, 24, 32.</p>
      </Card>

      <Card title="Buttons">
        <div className="flex flex-wrap gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="danger">Danger</Button>
          <Button disabled>Disabled</Button>
          <LinkButton href="/">Link styled as a button</LinkButton>
        </div>
        <p className="mt-2 text-sm text-slate-700">Primary: the one thing to do on a screen. Danger: actions that cannot be undone, always explained first.</p>
      </Card>

      <Card title="Form fields">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" hint="As it should appear on the board." required>{(p) => <input className="field" {...p} />}</Field>
          <Field label="Employee ID" error="That ID is already in use.">{(p) => <input className="field" defaultValue="1001" {...p} />}</Field>
          <Field label="Notes (optional)">{(p) => <textarea className="field" rows={3} {...p} />}</Field>
          <Field label="Category">{(p) => <select className="field" {...p}><option>Phone</option><option>Radio</option><option>Keys</option></select>}</Field>
        </div>
      </Card>

      <Card title="Messages">
        <div className="space-y-3">
          {TONES.map((t) => <Alert key={t} tone={t} title={`${t[0]!.toUpperCase()}${t.slice(1)}`}>Say what happened and what to do next.</Alert>)}
        </div>
      </Card>

      <Card title="Badges and equipment status">
        <div className="flex flex-wrap gap-2">{TONES.map((t) => <Badge key={t} tone={t}>{t}</Badge>)}</div>
        <div className="mt-3 flex flex-wrap gap-2">{["available", "checked_out", "overdue", "faulty", "missing", "retired"].map((s) => <StatusBadge key={s} status={s} />)}</div>
      </Card>

      <Card title="Empty and loading states">
        <div className="space-y-3">
          <EmptyState title="No equipment yet" action={<Button>Add the first item</Button>}>Add a phone, radio or set of keys, then print its QR label.</EmptyState>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-16" />
        </div>
      </Card>

      <Card title="Manager menu">
        <p className="mb-3 text-sm text-slate-700">Seven groups. A side column from 1024 px wide; a Menu button below that. Items a person has no permission for are not shown.</p>
        <div data-testid="nav-sample" className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <ManageNav sample groups={buildNav({ can: () => true, facilityCount: 2 })}><p className="text-sm text-slate-700">Page content appears here.</p></ManageNav>
        </div>
        <p className="mt-3 text-sm text-slate-700">Customer workspace (manager and owner screens): the same links in a navy side column, with icons and quiet group names.</p>
        <div data-testid="workspace-nav-sample" className="mt-2 overflow-hidden rounded-lg border border-slate-200">
          <ManageNav sample variant="workspace" navLabel="Workspace menu sample" groups={buildNav({ can: () => true, facilityCount: 2 })}><p className="text-sm text-slate-700">Page content appears here.</p></ManageNav>
        </div>
      </Card>

      <p className="text-sm text-slate-700"><LinkButton href="/manage">Open the manager area</LinkButton></p>
    </main>
  );
}
