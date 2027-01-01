"use client";
export function PrintButton({ label = "Print labels", secondary = false }: { label?: string; secondary?: boolean }) {
  return <button type="button" className={`btn ${secondary ? "btn-secondary" : "btn-primary"}`} onClick={() => window.print()}>{label}</button>;
}
