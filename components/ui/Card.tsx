import type { ReactNode } from "react";

export function Card({ title, children, className = "", as: Tag = "section" }: { title?: string; children: ReactNode; className?: string; as?: "section" | "div" | "article" }) {
  return (
    <Tag className={`card ${className}`}>
      {title && <h2 className="mb-2 text-lg font-semibold">{title}</h2>}
      {children}
    </Tag>
  );
}

export function PageHeader({ title, intro, actions }: { title: string; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-bold">{title}</h1>
        {intro && <p className="mt-1 text-slate-700">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
