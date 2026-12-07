import { MoreHorizontalIcon } from "lucide-react";

import { BroadcastPills, CopyValue, ShortId, SourceNote } from "@/components/broadcasts/parts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Broadcast } from "@/lib/broadcasts";
import { NONE } from "@/lib/format";

export type BroadcastAction =
  | "ingest"
  | "peers"
  | "set-source"
  | "replace-source"
  | "stop-source"
  | "key-name"
  | "register"
  | "delete";

export function ActionsMenu({
  broadcast,
  onAction,
}: {
  broadcast: Broadcast;
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
}) {
  const act = (action: BroadcastAction) => () => onAction(action, broadcast);
  return (
    // Not modal: a dialog opened from an item must not inherit the menu's pointer lock.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={`Actions for ${broadcast.name}`}
        >
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={act("ingest")}>Ingest URLs</DropdownMenuItem>
        <DropdownMenuItem onSelect={act("peers")}>Peers</DropdownMenuItem>
        {broadcast.source ? (
          <>
            <DropdownMenuItem onSelect={act("replace-source")}>
              Replace pull source
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={act("stop-source")}>Stop pull source</DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onSelect={act("set-source")}>Set pull source</DropdownMenuItem>
        )}
        {broadcast.keyName ? (
          <DropdownMenuItem onSelect={act("key-name")}>Key name</DropdownMenuItem>
        ) : null}
        {broadcast.catalog === "off" || broadcast.catalog === "disabled" ? (
          <DropdownMenuItem disabled={broadcast.catalog === "disabled"} onSelect={act("register")}>
            {broadcast.catalog === "disabled" ? "Register (private mode)" : "Register in catalog"}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={act("delete")}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * How many peers the engine serves the broadcast to, as a button opening the peer list; a dash
 * when the engine doesn't report it.
 */
export function PeerCount({
  broadcast,
  onAction,
}: {
  broadcast: Broadcast;
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
}) {
  if (broadcast.peers === null) {
    return (
      <span className="text-muted-foreground" title="This engine doesn't report served peers">
        {NONE}
      </span>
    );
  }
  const noun = broadcast.peers === 1 ? "peer" : "peers";
  return (
    <button
      type="button"
      onClick={() => onAction("peers", broadcast)}
      aria-label={`${broadcast.peers} ${noun} on ${broadcast.name}. Show peers`}
      className="rounded tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      {broadcast.peers}
    </button>
  );
}

interface ListProps {
  broadcasts: Broadcast[];
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
}

/** Desktop table; hidden below the `md` breakpoint, where cards take over. */
export function BroadcastTable({ broadcasts, onAction }: ListProps) {
  return (
    <div className="hidden overflow-hidden rounded-lg border md:block">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Broadcasts</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="w-[24%] px-3 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th
              scope="col"
              className="w-20 px-3 py-2 text-right font-medium"
              title="Peers the engine serves this broadcast to"
            >
              Peers
            </th>
            <th scope="col" className="w-[24%] px-3 py-2 font-medium">
              Content id
            </th>
            <th scope="col" className="w-14 px-3 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {broadcasts.map((broadcast) => (
            <tr key={broadcast.name} className="border-t align-top" data-broadcast={broadcast.name}>
              <td className="px-3 py-2.5">
                <div className="truncate font-medium" title={broadcast.name}>
                  {broadcast.name}
                </div>
                {broadcast.keyName ? (
                  <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                    <span className="shrink-0">Key name</span>
                    <ShortId
                      value={broadcast.keyName}
                      label={`Copy key name of ${broadcast.name}`}
                    />
                  </div>
                ) : null}
              </td>
              <td className="px-3 py-2.5">
                <div className="flex flex-col gap-1">
                  <BroadcastPills broadcast={broadcast} />
                  <SourceNote source={broadcast.source} />
                </div>
              </td>
              <td className="px-3 py-2.5 text-right">
                <PeerCount broadcast={broadcast} onAction={onAction} />
              </td>
              <td className="px-3 py-2.5">
                <ShortId
                  value={broadcast.contentId}
                  label={`Copy content id of ${broadcast.name}`}
                />
                {broadcast.catalogContentId ? (
                  <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                    <span className="shrink-0">Catalog</span>
                    <ShortId
                      value={broadcast.catalogContentId}
                      label={`Copy catalog content id of ${broadcast.name}`}
                    />
                  </div>
                ) : null}
              </td>
              <td className="px-2 py-1.5 text-right">
                <ActionsMenu broadcast={broadcast} onAction={onAction} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phone cards; hidden from the `md` breakpoint up. */
export function BroadcastCards({ broadcasts, onAction }: ListProps) {
  return (
    <ul className="flex flex-col gap-3 md:hidden" aria-label="Broadcasts">
      {broadcasts.map((broadcast) => (
        <li
          key={broadcast.name}
          data-broadcast={broadcast.name}
          className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3"
        >
          <div className="flex min-w-0 items-start justify-between gap-2">
            <h3 className="min-w-0 truncate pt-1 font-medium" title={broadcast.name}>
              {broadcast.name}
            </h3>
            <ActionsMenu broadcast={broadcast} onAction={onAction} />
          </div>
          <BroadcastPills broadcast={broadcast} />
          <SourceNote source={broadcast.source} />
          <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
            <span className="text-xs text-muted-foreground">Peers</span>
            <PeerCount broadcast={broadcast} onAction={onAction} />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">Content id</span>
            <CopyValue value={broadcast.contentId} label={`Copy content id of ${broadcast.name}`} />
          </div>
          {broadcast.catalogContentId ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">Catalog content id</span>
              <CopyValue
                value={broadcast.catalogContentId}
                label={`Copy catalog content id of ${broadcast.name}`}
              />
            </div>
          ) : null}
          {broadcast.keyName ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">Key name</span>
              <CopyValue value={broadcast.keyName} label={`Copy key name of ${broadcast.name}`} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
