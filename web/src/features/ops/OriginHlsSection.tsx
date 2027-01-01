import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";

import { Fact } from "@/components/layout/Facts";
import { Notice } from "@/components/layout/Notice";
import { Section, SectionText } from "@/components/layout/Page";
import { Button } from "@/components/ui/button";
import {
  EngineRequestError,
  engineRequest,
  opsKeys,
  parseOriginToken,
  useOriginHlsStatus,
} from "./api";
import { RequestError, useConfirmFocus } from "./components";

type StopOutcome = { kind: "stopped" } | { kind: "missing" } | { kind: "failed"; message: string };

/**
 * Stops one relay viewer. `/origin-hls/status` never lists tokens, so the viewer pastes the
 * token or the `stop_url` a JSON start returned. The token is held only in this form's state.
 */
function StopViewerForm({ engineId }: { engineId: string }) {
  const inputId = useId();
  const client = useQueryClient();
  const [input, setInput] = useState("");
  const [armedToken, setArmedToken] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<StopOutcome | null>(null);
  const token = parseOriginToken(input);
  const focus = useConfirmFocus(armedToken !== null);

  const stop = useMutation({
    mutationFn: (value: string) =>
      engineRequest(engineId, `/origin-hls/${value}`, { method: "DELETE" }),
    onSuccess: () => {
      setOutcome({ kind: "stopped" });
      setInput("");
    },
    onError: (error) => {
      // Only the engine's bare 404 means "no such viewer"; a proxy 404 such as `unknown_engine`
      // carries an error envelope and is a real failure.
      const missing =
        error instanceof EngineRequestError && error.status === 404 && error.kind === "unsupported";
      setOutcome(missing ? { kind: "missing" } : { kind: "failed", message: error.message });
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: opsKeys.route(engineId, "/origin-hls/status") }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setOutcome(null);
    setArmedToken(token);
  };

  return (
    <form
      onSubmit={submit}
      className="flex min-w-0 flex-col gap-2"
      aria-label="Stop a relay viewer"
    >
      <label htmlFor={inputId} className="text-xs text-muted-foreground">
        Stop a relay viewer: paste its token or <code className="font-mono">stop_url</code>
      </label>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
        <input
          id={inputId}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setArmedToken(null);
          }}
          autoComplete="off"
          spellCheck={false}
          placeholder="/origin-hls/<token>"
          className="h-9 w-full min-w-0 rounded-md sm:flex-1 border bg-background px-3 font-mono text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        />
        {armedToken ? (
          <span ref={focus.groupRef} className="inline-flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-9"
              autoFocus
              onClick={() => {
                focus.disarmed();
                stop.mutate(armedToken);
                setArmedToken(null);
              }}
            >
              Confirm stop
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-9"
              onClick={() => {
                focus.disarmed();
                setArmedToken(null);
              }}
            >
              Cancel
            </Button>
          </span>
        ) : (
          <Button
            ref={focus.triggerRef}
            type="submit"
            size="sm"
            variant="outline"
            className="h-9"
            disabled={!token || stop.isPending}
          >
            {stop.isPending ? "Stopping…" : "Stop viewer"}
          </Button>
        )}
      </div>
      {input.trim() && !token ? (
        <p className="text-xs text-destructive">No relay token found in that text.</p>
      ) : null}
      {armedToken ? (
        <p className="text-xs text-muted-foreground">
          This ends that viewer's playback. Other relay viewers are not affected.
        </p>
      ) : null}
      {outcome?.kind === "stopped" ? (
        <Notice role="status">Relay viewer stopped.</Notice>
      ) : outcome?.kind === "missing" ? (
        <Notice tone="warn" role="status">
          No such viewer: the token is unknown, expired or already stopped.
        </Notice>
      ) : outcome?.kind === "failed" ? (
        <Notice tone="bad" role="alert">
          Stop failed: {outcome.message}
        </Notice>
      ) : null}
    </form>
  );
}

/**
 * The managed origin HLS relay, for engines where it is on. An engine that does not report the
 * feature (`feature` is null) is asked through the relay's own status route, and the section
 * stays hidden unless that says the relay is on.
 */
export function OriginHlsSection({
  engineId,
  feature,
}: {
  engineId: string;
  feature: boolean | null;
}) {
  return feature === false ? null : <Relay engineId={engineId} known={feature === true} />;
}

function Relay({ engineId, known }: { engineId: string; known: boolean }) {
  const status = useOriginHlsStatus(engineId);
  if (status.data ? !status.data.enabled : !known) return null;
  return (
    <Section testId="origin-hls-section" title="Origin HLS relay">
      {status.isPending ? (
        <SectionText>Loading relay status…</SectionText>
      ) : status.data ? (
        <>
          <dl className="-mt-px">
            <Fact label="Active relay viewers">{status.data.activeSessions ?? "–"}</Fact>
          </dl>
          <p className="pb-3 text-xs text-muted-foreground">
            Relay viewers do not appear in Overview. The engine never lists their tokens or origin
            URLs.
          </p>
          <StopViewerForm engineId={engineId} />
        </>
      ) : (
        <div className="pt-3">
          <RequestError error={status.error} />
        </div>
      )}
    </Section>
  );
}
