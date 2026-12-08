import type * as React from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * A tooltip to the right of an icon in the collapsed sidebar rail, where it stands in for the
 * hidden label. The trigger keeps its own accessible name. With `show` false the tooltip stays
 * closed; the wrapper still renders, so toggling the rail never remounts (and unfocuses) the child.
 */
export function RailTooltip({
  label,
  show = true,
  children,
}: {
  label: React.ReactNode;
  show?: boolean;
  children: React.ReactElement;
}) {
  return (
    <Tooltip open={show ? undefined : false}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
