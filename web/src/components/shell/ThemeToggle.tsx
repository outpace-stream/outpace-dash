import { Monitor, Moon, Sun } from "lucide-react";

import { RailTooltip } from "@/components/shell/RailTooltip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type ThemeChoice, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export const themeOptions: {
  value: ThemeChoice;
  label: string;
  icon: typeof Moon;
}[] = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
];

function optionFor(choice: ThemeChoice) {
  return themeOptions.find((option) => option.value === choice) ?? themeOptions[0];
}

/** Icon button with a menu, for the desktop sidebar (`rail`: the collapsed icon rail). */
export function ThemeMenu({ rail = false }: { rail?: boolean }) {
  const { choice, setChoice } = useTheme();
  const current = optionFor(choice);
  const Icon = current?.icon ?? Moon;
  return (
    <DropdownMenu>
      <RailTooltip show={rail} label={`Theme: ${current?.label}`}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Theme: ${current?.label}. Change theme`}>
            <Icon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </RailTooltip>
      <DropdownMenuContent align="end" side={rail ? "right" : "top"}>
        <DropdownMenuLabel className="text-xs text-muted-foreground">Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={choice}
          onValueChange={(value) => setChoice(value as ThemeChoice)}
        >
          {themeOptions.map(({ value, label, icon: OptionIcon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <OptionIcon aria-hidden />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Segmented control, for the phone More sheet. */
export function ThemeSegmented() {
  const { choice, setChoice } = useTheme();
  return (
    <fieldset className="grid grid-cols-3 gap-1 rounded-lg border bg-panel2 p-1">
      <legend className="sr-only">Theme</legend>
      {themeOptions.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={choice === value}
          onClick={() => setChoice(value)}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
            choice === value && "bg-card text-foreground shadow-sm",
          )}
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </button>
      ))}
    </fieldset>
  );
}
