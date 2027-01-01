/**
 * Synthetic `/api/engines` body for development, screenshots and tests. Served by the Vite dev
 * and preview servers when `OUTPACE_DASH_MOCK=1`; never bundled into the app.
 */
export const mockEngines = {
  engines: [
    {
      id: "home",
      name: "Home server",
      public_url: "http://192.168.1.10:6878",
      addresses: [{ name: "Tailscale", url: "http://100.64.0.10:6878" }],
      reachable: true,
      version: "1.5.0",
      dashboard_address: "172.18.0.3",
    },
    {
      id: "nas",
      name: "NAS",
      public_url: null,
      reachable: true,
      version: "1.4.2",
    },
    {
      id: "office",
      name: "Office laptop",
      public_url: null,
      reachable: false,
      version: null,
    },
  ],
};

/** Stress variant for layout checks: long names, a digits-only id and an invalid config file. */
export const mockEnginesLong = {
  engines: [
    {
      id: "living-room-media-server-with-a-long-id",
      name: "Living room media server with a remarkably long descriptive name",
      public_url: "http://192.168.1.20:6878",
      reachable: true,
      version: "1.5.0-rc.12+build.20261205",
    },
    { id: "2", name: "Second engine", public_url: null, reachable: false, version: null },
  ],
  config_error:
    "/config/dash.toml line 14, column 3: expected a table header such as [[engine]] but found an unterminated string that runs to the end of the file",
};
