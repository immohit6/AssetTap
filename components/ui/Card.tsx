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
    <header className="page-header mb-6 flex flex-wrap items-start justify-between gap-x-5 gap-y-3 rounded-2xl border border-brand-line bg-white px-5 py-4 sm:px-6 sm:py-5">
      <div className="min-w-0 max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">{title}</h1>
        {intro && <p className="mt-2 leading-relaxed text-slate-700">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
