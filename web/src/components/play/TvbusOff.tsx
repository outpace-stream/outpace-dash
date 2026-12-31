import { Link } from "@tanstack/react-router";

/** Why a TVBus stream cannot run on an engine with TVBus off, and where to turn it on. */
export function TvbusOff({ engine }: { engine: { id: string; name: string } }) {
  return (
    <span data-testid="tvbus-off">
      TVBus is off on {engine.name}. It is experimental: turn on{" "}
      <Link
        to="/settings"
        search={{ engine: engine.id, group: "tvbus" }}
        className="font-mono underline underline-offset-4"
      >
        tvbus.enabled
      </Link>{" "}
      (OUTPACE_ENABLE_TVBUS=1), then restart the engine. Engines up to v1.7.0 do not have it.
    </span>
  );
}
