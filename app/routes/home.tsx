import * as React from "react";
import { Moon, Plus, Ruler, Sun } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { Button, buttonVariants } from "~/components/ui/button";
import {
  DomainSwitch,
  DomainSwitchScope,
  DomainSwitchToggle,
  useDomainSwitch,
} from "~/components/ui/domain-switch";
import { Redline } from "~/components/ui/redline";
import { Separator } from "~/components/ui/separator";
import { cn } from "~/lib/utils";
import type { Route } from "./+types/home";

const SOCIAL_LINKS = [
  { label: "GitHub", href: "https://github.com/INEWSK" },
  { label: "X", href: "https://x.com/airlues" },
  { label: "Instagram", href: "https://www.instagram.com/airlues" },
  { label: "Telegram", href: "https://t.me/inewsk" },
] as const;

export const meta: Route.MetaFunction = () => [
  { title: "Yuji (INEWSK)" },
  { name: "description", content: "静かな雨の夜に、小さな未来を編む。" },
];

interface HomeContentProps {
  inspectorEnabled: boolean;
  onToggleInspector: () => void;
}

interface CornerMarksProps {
  dark: boolean;
  inspectorEnabled: boolean;
}

function CornerMarks({ dark, inspectorEnabled }: CornerMarksProps) {
  const cornerClass =
    "pointer-events-none absolute flex items-center gap-2 font-sans text-xs leading-none uppercase tracking-widest text-muted-foreground/50 select-none";
  const markClass = "size-3 shrink-0 text-muted-foreground/50";

  return (
    <div aria-hidden="true">
      <div className={cn(cornerClass, "top-6 left-6 sm:top-8 sm:left-8")}>
        <Plus className={markClass} strokeWidth={1.25} aria-hidden="true" />
        <span>{dark ? "Dark" : "Light"}</span>
      </div>
      <div className={cn(cornerClass, "top-6 right-6 sm:top-8 sm:right-8")}>
        <span>{inspectorEnabled ? "Redline On" : "Redline Off"}</span>
        <Plus className={markClass} strokeWidth={1.25} aria-hidden="true" />
      </div>
      <div className={cn(cornerClass, "bottom-6 left-6 sm:bottom-8 sm:left-8")}>
        <Plus className={markClass} strokeWidth={1.25} aria-hidden="true" />
      </div>
      <div className={cn(cornerClass, "right-6 bottom-6 sm:right-8 sm:bottom-8")}>
        <Plus className={markClass} strokeWidth={1.25} aria-hidden="true" />
      </div>
    </div>
  );
}

function HomeContent({ inspectorEnabled, onToggleInspector }: HomeContentProps) {
  const { world } = useDomainSwitch();
  const dark = world === "inside";
  const linksHeadingId = React.useId();
  const themeToggleClassName = buttonVariants({
    variant: "outline",
    size: "icon",
    className:
      "text-muted-foreground focus-visible:ring-offset-0 active:not-aria-[haspopup]:translate-y-0",
  });
  const inspectorToggleClassName = cn(
    "cursor-pointer active:scale-95 active:not-aria-[haspopup]:translate-y-0",
    inspectorEnabled ? "bg-muted text-foreground dark:bg-muted" : "text-muted-foreground",
  );

  return (
    <div
      className={cn(
        dark && "dark",
        "relative flex min-h-dvh flex-col items-center bg-background px-6 pt-28 pb-16 text-center font-serif text-sm leading-relaxed text-foreground sm:pt-32",
      )}
    >
      <CornerMarks dark={dark} inspectorEnabled={inspectorEnabled} />

      <header data-redline="header" className="flex flex-col items-center">
        <Avatar data-redline="avatar" className="mb-4 size-16 ring-1 ring-border">
          <AvatarImage src="/avatar.jpg" alt="Yuji" keepMounted className="data-[error]:hidden" />
          <AvatarFallback>Y</AvatarFallback>
        </Avatar>
        <h1
          data-redline="name"
          className="m-0 cursor-default text-xl leading-normal font-normal tracking-wider"
        >
          Yuji (INEWSK)
        </h1>
        <p
          data-redline="years"
          className="mt-2 mb-0 cursor-default font-sans text-xs leading-normal font-normal tracking-widest text-muted-foreground tabular-nums"
        >
          1998 - Now
        </p>
        <p
          data-redline="slogan"
          lang="ja"
          className="mt-5 mb-0 cursor-default text-sm leading-relaxed font-normal tracking-widest"
        >
          静かな雨の夜に、小さな未来を編む。
        </p>
      </header>

      <main data-redline="links" className="my-12 flex flex-col items-center gap-6">
        <section aria-labelledby={linksHeadingId} className="flex flex-col items-center">
          <h2
            id={linksHeadingId}
            data-redline="links-heading"
            className="mb-4 flex cursor-default items-center font-sans text-xs leading-normal font-normal uppercase tracking-widest text-muted-foreground"
          >
            <Separator
              aria-hidden="true"
              className="mr-3 bg-border data-[orientation=horizontal]:w-6"
            />
            Links
            <Separator
              aria-hidden="true"
              className="ml-3 bg-border data-[orientation=horizontal]:w-6"
            />
          </h2>
          <ul className="m-0 flex list-none flex-row flex-wrap items-center justify-center p-0 sm:flex-nowrap sm:divide-x sm:divide-border">
            {SOCIAL_LINKS.map((link, index) => {
              const indexLabel = String(index + 1).padStart(2, "0");

              return (
                <li
                  key={link.href}
                  data-redline={`link-${link.label.toLowerCase()}`}
                  className="px-4 py-1.5 sm:px-5"
                >
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    className="group inline-flex items-baseline gap-1.5 border-b border-transparent pb-0.5 tracking-wide text-foreground no-underline transition-colors duration-300 hover:border-muted-foreground focus-visible:rounded-xs focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className="font-sans text-xs leading-none tracking-wider text-muted-foreground/50 tabular-nums transition-colors duration-300 group-hover:text-foreground"
                    >
                      {indexLabel}
                    </span>
                    <span>{link.label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>

        <p
          data-redline="links-closing"
          className="m-0 cursor-default text-xs leading-normal tracking-widest text-muted-foreground"
        >
          Wherever the wind blows.
        </p>
      </main>

      <footer data-redline="footer" className="mt-auto flex flex-col items-center">
        <p
          data-redline="status"
          className="m-0 cursor-default font-sans text-xs leading-normal tracking-widest text-muted-foreground"
        >
          Page under construction.
        </p>
        <div data-redline="controls" className="mt-6 flex items-center gap-3">
          <DomainSwitchToggle
            data-redline="theme-toggle"
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            className={themeToggleClassName}
          >
            {dark ? (
              <Moon className="size-4" aria-hidden="true" />
            ) : (
              <Sun className="size-4" aria-hidden="true" />
            )}
          </DomainSwitchToggle>
          <Button
            type="button"
            variant="outline"
            size="icon"
            data-redline="inspector-toggle"
            aria-pressed={inspectorEnabled}
            aria-label={inspectorEnabled ? "Hide spacing inspector" : "Show spacing inspector"}
            onClick={onToggleInspector}
            className={inspectorToggleClassName}
          >
            <Ruler className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </footer>
    </div>
  );
}

export default function Home() {
  const [inspectorEnabled, setInspectorEnabled] = React.useState(true);

  return (
    <DomainSwitch>
      <Redline
        active={inspectorEnabled}
        hoverDelay={0.22}
        selector="[data-redline]"
        interactiveSelector="a[href], button"
        aria-label="Page spacing inspector"
        className="min-h-dvh focus-visible:-outline-offset-2"
      >
        <DomainSwitchScope className="min-h-dvh" seamClassName="text-foreground">
          <HomeContent
            inspectorEnabled={inspectorEnabled}
            onToggleInspector={() => setInspectorEnabled((enabled) => !enabled)}
          />
        </DomainSwitchScope>
      </Redline>
    </DomainSwitch>
  );
}
