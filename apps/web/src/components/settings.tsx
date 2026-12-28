import type { ReactNode } from "react";

/** A settings page's name, above what it holds. */
export function Title({ children }: { children: ReactNode }) {
  return <h1 className="text-[22px] font-semibold">{children}</h1>;
}

/** A card of settings that go together, named where a page has several. */
export function Section({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border"
    >
      {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

/** A setting on one line: what it is, then its value or its control. */
export function Row({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-7 items-center gap-2.5 text-sm">
      <span className="min-w-0 flex-1">{label}</span>
      {children}
    </div>
  );
}
