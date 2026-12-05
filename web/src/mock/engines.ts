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
      reachable: true,
      version: "1.5.0",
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
