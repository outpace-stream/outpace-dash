import { Activity } from "lucide-react";

export function Brand() {
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-lg bg-primary/15 text-primary">
        <Activity aria-hidden className="size-4" />
      </span>
      <span>
        outpace<span className="text-muted-foreground">dash</span>
      </span>
    </span>
  );
}
