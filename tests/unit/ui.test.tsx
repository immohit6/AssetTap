import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import { Alert, Badge, Button, Field, buttonClass } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";
import { Flash } from "@/components/Flash";

describe("design system components", () => {
  it("urgent alerts interrupt, calm ones are polite", () => {
    expect(html(<Alert tone="danger">x</Alert>)).toContain('role="alert"');
    expect(html(<Alert tone="warning">x</Alert>)).toContain('role="alert"');
    for (const t of ["neutral", "info", "success"] as const) expect(html(<Alert tone={t}>x</Alert>)).toContain('role="status"');
  });

  it("Field ties label, hint and error to the control", () => {
    const out = html(<Field label="Name" hint="Shown on the board" error="Required" required>{(p) => <input {...p} />}</Field>);
    const id = /<label for="([^"]+)"/.exec(out)![1]!;
    expect(out).toContain(`id="${id}"`);
    expect(out).toContain(`id="${id}-hint"`);
    expect(out).toContain(`id="${id}-error"`);
    expect(out).toMatch(new RegExp(`aria-describedby="${id}-hint ${id}-error"`));
    expect(out).toContain('aria-invalid="true"');
    expect(out).toContain('aria-required="true"');
  });

  it("Field without hint or error adds no description or invalid state", () => {
    const out = html(<Field label="Name">{(p) => <input {...p} />}</Field>);
    expect(out).not.toContain("aria-describedby");
    expect(out).not.toContain("aria-invalid");
  });

  it("buttons default to type=button so they never submit a form by accident", () => {
    expect(html(<Button>Go</Button>)).toContain('type="button"');
    expect(html(<Button type="submit">Go</Button>)).toContain('type="submit"');
    expect(buttonClass("danger")).toContain("btn-danger");
  });

  it("every status badge shows words, not just colour", () => {
    for (const s of ["available", "checked_out", "overdue", "faulty", "retired"]) expect(html(<StatusBadge status={s} />)).toMatch(/>[A-Za-z ]+</);
    expect(html(<Badge tone="success">Ok</Badge>)).toContain(">Ok<");
  });

  it("Flash only shows known codes, as the right kind of alert", () => {
    expect(html(<Flash error="no_access" />)).toContain('role="alert"');
    expect(html(<Flash ok="item_retired" />)).toContain('role="status"');
    expect(html(<Flash error="Free text from a link" />)).toBe("");
  });
});
