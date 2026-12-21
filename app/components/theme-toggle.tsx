import { Moon, Sun } from "lucide-react";

import { buttonVariants } from "~/components/ui/button";
import { DomainSwitchToggle, useDomainSwitch } from "~/components/ui/domain-switch";

export function ThemeToggle() {
  const { checked, world } = useDomainSwitch();
  // read fixed world polarity instead of darkAtom so icons stay stable mid-wipe
  const dark = world ? world === "inside" : checked;

  return (
    <DomainSwitchToggle
      data-redline="theme-toggle"
      data-theme-origin=""
      aria-label="Dark mode"
      className={buttonVariants({
        variant: "outline",
        size: "icon",
        className:
          "text-muted-foreground focus-visible:ring-offset-0 active:not-aria-[haspopup]:translate-y-0",
      })}
    >
      {dark ? (
        <Moon className="size-4" aria-hidden="true" />
      ) : (
        <Sun className="size-4" aria-hidden="true" />
      )}
    </DomainSwitchToggle>
  );
}
