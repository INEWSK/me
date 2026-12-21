import { useAtom } from "jotai";
import { Ruler } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { redlineAtom } from "~/state/ui";

export function RedlineToggle() {
  const [redline, setRedline] = useAtom(redlineAtom);

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      data-redline="redline-toggle"
      aria-pressed={redline}
      aria-label="Spacing inspector"
      onClick={() => setRedline((prev) => !prev)}
      className={cn(
        "cursor-pointer active:scale-95 active:not-aria-[haspopup]:translate-y-0",
        redline ? "bg-muted text-foreground dark:bg-muted" : "text-muted-foreground",
      )}
    >
      <Ruler className="size-4" aria-hidden="true" />
    </Button>
  );
}
