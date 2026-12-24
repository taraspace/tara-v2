import Link from "next/link";
import type { ReactNode } from "react";

import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { ThemeToggle } from "@/components/theme-toggle";

type AuthShellProps = {
  children: ReactNode;
  description?: string;
  footer?: ReactNode;
  title: string;
};

export function AuthShell({ children, description, footer, title }: AuthShellProps) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="min-h-dvh">
        <section className="flex min-h-dvh flex-col px-5 py-6 sm:px-8 lg:px-12 xl:px-16">
          <header className="flex items-center justify-between">
            <Link href="/" aria-label="TaraSpace home">
              <TaraLogo />
            </Link>
            <ThemeToggle />
          </header>

          <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-16">
            <div className="mb-9">
              <h1 className="text-4xl font-medium leading-[1.08] tracking-[-0.045em] sm:text-[42px]">
                {title}
              </h1>
              {description ? <p className="mt-4 max-w-sm text-[15px] leading-7 text-muted-foreground">{description}</p> : null}
            </div>
            {children}
            {footer ? <div className="mt-8 border-t border-border pt-6 text-sm text-muted-foreground">{footer}</div> : null}
          </div>

        </section>
      </div>
    </main>
  );
}
