import { useId } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import { rendererAddresses, useAddresses } from "@/lib/addresses";
import { useEngines } from "@/lib/engines";

/**
 * Where the renderer fetches the stream from. Automatic leaves it to the engine, which uses the
 * address that routes to the renderer. Hidden for engines that can't be told.
 */
export function AddressSelect({
  engineId,
  value,
  onChange,
  disabled,
}: {
  engineId: string;
  /** Null is automatic. */
  value: string | null;
  onChange: (base: string | null) => void;
  disabled?: boolean;
}) {
  const selectId = useId();
  const engine = useEngines().data?.engines.find((item) => item.id === engineId) ?? null;
  const addresses = useAddresses(engine);
  if (!addresses?.baseUrl) return null;
  const options = rendererAddresses(addresses.options);
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      <label htmlFor={selectId} className="flex min-w-0 flex-col gap-1">
        Address for the TV
        <NativeSelect
          id={selectId}
          className="w-full"
          value={value ?? ""}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value || null)}
        >
          <option value="">Automatic (recommended)</option>
          {options.map((option) => (
            <option key={option.base} value={option.base}>
              {option.label}: {option.base}
            </option>
          ))}
        </NativeSelect>
      </label>
      {value ? <p>The TV itself must be able to open this address, not just this device.</p> : null}
    </div>
  );
}
