import type { ReactNode } from "react";

/** The heading every workspace screen opens with: section, title, one line of purpose, and its main actions. */
export function PageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description?: string; actions?: ReactNode }) {
    return (
        <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
                <p className="crm-eyebrow flex items-center gap-2.5">
                    <span aria-hidden="true" className="h-px w-6 bg-[var(--crm-accent-text)]" />
                    {eyebrow}
                </p>
                <h1 className="mt-2 text-3xl font-bold tracking-tight text-text-primary md:text-4xl">{title}</h1>
                {description && <p className="mt-2 text-[15px] text-text-secondary">{description}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
    );
}
