import { afterEach, describe, expect, it, vi } from "vitest";

import {
  broadcastNameProblem,
  buildSourceConfig,
  createBroadcast,
  curlPutCommand,
  describeError,
  fetchBroadcastPeers,
  fetchBroadcasts,
  httpIngestUrl,
  ingestEndpoint,
  isLoopbackListen,
  parseBroadcasts,
  parseEngineInfo,
  replaceSource,
  rtmpServerUrl,
  rtmpUrl,
  SourceDetachedError,
  srtUrl,
} from "@/lib/broadcasts";
import { EngineApiError } from "@/lib/engine-api";

it("leaves nothing a shell could act on in the curl command", () => {
  const command = (host: string) => curlPutCommand(`http://${host}/b`);
  expect(command("192.168.1.10:6878")).toBe("curl -T - http://192.168.1.10:6878/b");
  expect(command("[fd00::1]:6878")).toBe('curl -T - "http://[fd00::1]:6878/b"');
  expect(command("<engine-host>")).toBe('curl -T - "http://<engine-host>/b"');
  expect(command("a/x&calc&y")).toBe("curl -T - http://a/x%26calc%26y/b");
  expect(command("a/$(id)")).toBe("curl -T - http://a/%24%28id%29/b");
  // No `%NAME%` survives for `cmd` to expand, while a valid escape keeps its meaning.
  expect(command("a/%PATH%")).toBe("curl -T - http://a/%25PATH%25/b");
  expect(command("a/%DATE%")).toBe("curl -T - http://a/%25DATE%25/b");
  expect(command("a/%26%C3%A9")).toBe("curl -T - http://a/%26%C3%A9/b");
  for (const char of "%$`;&|'\"!()*~^{}\\ \n") {
    expect(command(`a/${char}`)).toMatch(/^curl -T - http:\/\/a\/%[0-9A-F]{2}\/b$/);
  }
});

const PLACEHOLDER = "0123456789abcdef0123456789abcdef01234567";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("broadcast names", () => {
  it("accepts the engine's alphabet", () => {
    for (const name of ["my-channel", "A.b_c-1", "x", "a".repeat(64), "..."]) {
      expect(broadcastNameProblem(name)).toBeNull();
    }
  });

  it("rejects empty, long, dot-only and foreign names", () => {
    expect(broadcastNameProblem("")).toMatch(/Enter a name/);
    expect(broadcastNameProblem("a".repeat(65))).toMatch(/64/);
    expect(broadcastNameProblem(".")).toMatch(/can't be/);
    expect(broadcastNameProblem("..")).toMatch(/can't be/);
    for (const name of ["has space", "slash/name", "ñame", "tab\t"]) {
      expect(broadcastNameProblem(name)).toMatch(/ASCII/);
    }
  });
});

describe("pull source config", () => {
  it("sends only the fields that were filled", () => {
    expect(buildSourceConfig({ url: " https://source.example.com/live.ts " })).toEqual({
      config: { url: "https://source.example.com/live.ts" },
      error: null,
    });
    expect(
      buildSourceConfig({
        url: "http://source.example.com:8080/live.ts?token=abc",
        connectTimeoutSecs: "10",
        readTimeoutSecs: "",
        reconnectInitialSecs: "2",
        reconnectMaxSecs: "60",
      }).config,
    ).toEqual({
      url: "http://source.example.com:8080/live.ts?token=abc",
      connect_timeout_secs: 10,
      reconnect_initial_secs: 2,
      reconnect_max_secs: 60,
    });
  });

  it("applies the engine's URL rules", () => {
    const error = (url: string) => buildSourceConfig({ url }).error;
    expect(error("")).toMatch(/Enter the source URL/);
    expect(error("not a url")).toMatch(/full http/);
    expect(error("ftp://source.example.com/x")).toMatch(/Only http/);
    expect(error("https://user:pass@source.example.com/x")).toMatch(/Credentials/);
    expect(error("https://@source.example.com/x")).toMatch(/Credentials/);
    expect(error("https://source.example.com/x#frag")).toMatch(/fragment/);
    expect(error("https://source.example.com:0/x")).toMatch(/Port 0/);
    expect(error(`https://source.example.com/${"a".repeat(8200)}`)).toMatch(/8192/);
  });

  it("checks timing ranges and their order", () => {
    const error = (form: Record<string, string>) =>
      buildSourceConfig({ url: "https://source.example.com/x", ...form }).error;
    expect(error({ connectTimeoutSecs: "61" })).toMatch(/between 1 and 60/);
    expect(error({ readTimeoutSecs: "0" })).toMatch(/between 1 and 300/);
    expect(error({ readTimeoutSecs: "1.5" })).toMatch(/whole number/);
    expect(error({ reconnectInitialSecs: "40" })).toMatch(/can't be longer/);
    expect(error({ reconnectInitialSecs: "40", reconnectMaxSecs: "40" })).toBeNull();
  });
});

describe("ingest URLs", () => {
  it("uses the public host with the listener's port", () => {
    const endpoint = ingestEndpoint("0.0.0.0:1935", "http://192.168.1.10:6878");
    expect(endpoint).toEqual({
      hostPort: "192.168.1.10:1935",
      loopbackOnly: false,
      hostUnknown: false,
    });
    if (!endpoint) throw new Error("no endpoint");
    expect(rtmpServerUrl(endpoint)).toBe("rtmp://192.168.1.10:1935/live");
    expect(rtmpUrl(endpoint, "my-channel")).toBe("rtmp://192.168.1.10:1935/live/my-channel");
    expect(srtUrl(endpoint, "my-channel")).toBe(
      "srt://192.168.1.10:1935?mode=caller&streamid=my-channel&passphrase=<passphrase>&pkt_size=1316",
    );
  });

  it("never shows a wildcard host and brackets IPv6", () => {
    expect(ingestEndpoint("[::]:1935", null)).toMatchObject({
      hostPort: "<engine-host>:1935",
      hostUnknown: true,
    });
    expect(ingestEndpoint("[fd00::5]:1935", null)?.hostPort).toBe("[fd00::5]:1935");
    expect(ingestEndpoint("0.0.0.0:1935", "http://[fd00::5]:6878")?.hostPort).toBe(
      "[fd00::5]:1935",
    );
    expect(ingestEndpoint("10.0.0.2:1935", null)?.hostPort).toBe("10.0.0.2:1935");
  });

  it("flags loopback listeners", () => {
    expect(ingestEndpoint("127.0.0.1:1935", "http://192.168.1.10:6878")).toEqual({
      hostPort: "127.0.0.1:1935",
      loopbackOnly: true,
      hostUnknown: false,
    });
    expect(ingestEndpoint("[::1]:9000", null)?.loopbackOnly).toBe(true);
  });

  it("detects loopback listeners", () => {
    expect(isLoopbackListen("127.0.0.1:6878")).toBe(true);
    expect(isLoopbackListen("[::1]:6878")).toBe(true);
    expect(isLoopbackListen("0.0.0.0:6878")).toBe(false);
    expect(isLoopbackListen(null)).toBe(false);
  });

  it("builds the raw HTTP ingest URL", () => {
    expect(httpIngestUrl("http://192.168.1.10:6878/", null, "my-channel")).toBe(
      "http://192.168.1.10:6878/broadcast/my-channel",
    );
    expect(httpIngestUrl(null, "127.0.0.1:6878", "my-channel")).toBe(
      "http://127.0.0.1:6878/broadcast/my-channel",
    );
  });
});

describe("parsers", () => {
  it("parses the broadcast list and drops malformed entries", () => {
    const list = parseBroadcasts({
      broadcasts: [
        {
          name: "my-channel",
          content_id: PLACEHOLDER,
          infohash: PLACEHOLDER,
          catalog_content_id: null,
          key_name: null,
          state: "ingesting",
          ingest: "pull",
          source: { state: "backoff", attempts: 2, last_error: "upstream_eof", retry_in_ms: 950 },
          catalog: "pending",
          peers: 3,
          ingesting_ms: 61_000,
          ingested: 9_400,
          uploaded: 1_000,
          ingest_rate: 512,
          upload_rate: null,
          extra: true,
        },
        { content_id: PLACEHOLDER },
        "nope",
      ],
    });
    expect(list).toEqual([
      {
        name: "my-channel",
        contentId: PLACEHOLDER,
        infohash: PLACEHOLDER,
        catalogContentId: null,
        keyName: null,
        state: "ingesting",
        ingest: "pull",
        source: { state: "backoff", attempts: 2, lastError: "upstream_eof", retryInMs: 950 },
        catalog: "pending",
        peers: 3,
        ingestingMs: 61_000,
        ingested: 9_400,
        uploaded: 1_000,
        ingestRate: 512,
        uploadRate: null,
      },
    ]);
    const old = parseBroadcasts({ broadcasts: [{ name: "old" }] })[0];
    expect(old?.peers).toBeNull();
    expect(old?.ingestingMs).toBeNull();
    expect(old?.uploaded).toBeNull();
    expect(() => parseBroadcasts({})).toThrow();
  });

  it("reads features and listeners from the engine summary", () => {
    expect(
      parseEngineInfo({
        features: { broadcasts: true, srt: false },
        config: { listen: { http: "127.0.0.1:6878", rtmp: "127.0.0.1:1935", srt: null } },
      }),
    ).toEqual({
      broadcasts: true,
      catalogRegister: null,
      srt: false,
      listen: { http: "127.0.0.1:6878", rtmp: "127.0.0.1:1935", srt: null },
    });
  });
});

describe("engine calls", () => {
  const json = (body: unknown, status = 200) => Response.json(body, { status });

  it("reads a broadcast's served peers, an old engine and a deleted broadcast", async () => {
    const answers = [
      json({
        name: "my-channel",
        peers: [
          {
            address: "203.0.113.24",
            client: { version: "3020000", platform: "0" },
            peer_interested: true,
            am_choking: false,
            uploaded: 4096,
            upload_rate: 1024,
            connected_ms: 5000,
          },
          { address: null, client: null, peer_interested: false, am_choking: true },
        ],
      }),
      new Response("", { status: 404 }),
      json({ error: { code: "broadcast_not_found" } }, 404),
      json({ error: { code: "engine_unreachable" } }, 502),
    ];
    const fetchMock = vi.fn(async () => answers.shift() as Response);
    vi.stubGlobal("fetch", fetchMock);

    const ok = await fetchBroadcastPeers("home", "my-channel");
    expect(fetchMock).toHaveBeenCalledWith("/e/home/broadcast/my-channel/peers", expect.anything());
    expect(ok.kind).toBe("ok");
    const peers = ok.kind === "ok" ? ok.peers : [];
    expect(peers).toHaveLength(2);
    expect(peers[0]).toMatchObject({
      address: "203.0.113.24",
      clientVersion: "3020000",
      peerInterested: true,
      amChoking: false,
      uploaded: 4096,
      uploadRate: 1024,
      connectedMs: 5000,
      downloadRate: null,
      seeder: false,
    });
    expect(peers[1]?.address).toBeNull();
    expect(await fetchBroadcastPeers("home", "my-channel")).toEqual({ kind: "unsupported" });
    expect(await fetchBroadcastPeers("home", "my-channel")).toEqual({ kind: "gone" });
    await expect(fetchBroadcastPeers("home", "my-channel")).rejects.toBeInstanceOf(EngineApiError);
  });

  it("tells a disabled feature from an engine without the route", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: { code: "broadcasts_disabled" } }, 404)),
    );
    expect(await fetchBroadcasts("nas")).toEqual({ kind: "disabled" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    expect(await fetchBroadcasts("old")).toEqual({ kind: "unsupported" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: { code: "unknown_engine", message: "no engine" } }, 404)),
    );
    await expect(fetchBroadcasts("gone")).rejects.toBeInstanceOf(EngineApiError);
  });

  it("creates an identity with an empty PUT", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      json({ name: "my-channel", content_id: PLACEHOLDER, infohash: PLACEHOLDER }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await createBroadcast("home", "my-channel")).toEqual({
      name: "my-channel",
      contentId: PLACEHOLDER,
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/e/home/broadcast/my-channel");
    expect(init?.method).toBe("PUT");
    expect((init?.body as Uint8Array | undefined)?.byteLength).toBe(0);
  });

  const recordCalls = (answer: (method: string, attempt: number) => Response) => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push(
          `${method} ${url} ${(init?.headers as Record<string, string>)?.["Content-Type"] ?? ""}`,
        );
        return answer(method, calls.filter((call) => call.startsWith(method)).length);
      }),
    );
    return calls;
  };

  it("replaces a source in place when the engine accepts it", async () => {
    const calls = recordCalls(() => json({}, 202));
    await replaceSource("home", "my-channel", { url: "https://source.example.com/x" });
    expect(calls).toEqual(["PUT /e/home/broadcast/my-channel/source application/json"]);
  });

  it("detaches and attaches again only on a source conflict", async () => {
    const calls = recordCalls((method, attempt) =>
      method === "DELETE"
        ? new Response(null, { status: 204 })
        : attempt === 1
          ? json({ error: { code: "source_conflict" } }, 409)
          : json({}, 202),
    );
    await replaceSource("home", "my-channel", { url: "https://source.example.com/x" });
    expect(calls).toEqual([
      "PUT /e/home/broadcast/my-channel/source application/json",
      "DELETE /e/home/broadcast/my-channel/source ",
      "PUT /e/home/broadcast/my-channel/source application/json",
    ]);
  });

  it("reports a stopped old source when the second attach fails", async () => {
    recordCalls((method, attempt) =>
      method === "DELETE"
        ? new Response(null, { status: 204 })
        : attempt === 1
          ? json({ error: { code: "source_conflict" } }, 409)
          : json({ error: { code: "source_address_blocked" } }, 400),
    );
    const error = await replaceSource("home", "my-channel", {
      url: "https://source.example.com/x",
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SourceDetachedError);
    expect(describeError(error)).toMatch(
      /^The old source was stopped; the new one wasn't attached: The source is on a private/,
    );
  });

  it("does not detach on other failures", async () => {
    const calls = recordCalls(() => json({ error: { code: "producer_conflict" } }, 409));
    await expect(
      replaceSource("home", "my-channel", { url: "https://source.example.com/x" }),
    ).rejects.toMatchObject({ code: "producer_conflict" });
    expect(calls).toHaveLength(1);
  });

  it("describes engine error codes", () => {
    expect(
      describeError(new EngineApiError("HTTP 422", 422, "catalog_disabled_in_private_mode")),
    ).toMatch(/private peer mode/);
    expect(describeError(new EngineApiError("network error", null))).toMatch(/can't be reached/);
    expect(describeError(new EngineApiError("odd", 500, "weird_code"))).toBe("odd (weird_code)");
    for (const code of [
      "source_request_too_large",
      "source_content_type_required",
      "broadcast_state_invalid",
      "piece_index_exhausted",
      "broadcast_cleanup_timeout",
    ]) {
      expect(describeError(new EngineApiError("HTTP 500", 500, code))).not.toMatch(/HTTP|\(/);
    }
  });
});
