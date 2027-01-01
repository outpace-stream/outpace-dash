/**
 * A stand-in for hls.js in component tests: records the source each instance loads and lets a
 * test emit hls.js events. Install with `vi.mock("hls.js", () => ({ default: FakeHls }))`.
 */
type Handler = (event: string, data: unknown) => void;

export class FakeHls {
  static instances: FakeHls[] = [];
  static isSupported() {
    return true;
  }
  static Events = { BUFFER_CODECS: "hlsBufferCodecs", ERROR: "hlsError" };
  static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };

  readonly config: Record<string, unknown>;
  source: string | null = null;
  destroyed = false;
  media: HTMLMediaElement | null = null;
  private handlers = new Map<string, Handler>();

  constructor(config: Record<string, unknown>) {
    this.config = config;
    FakeHls.instances.push(this);
  }
  on(event: string, handler: Handler) {
    this.handlers.set(event, handler);
  }
  attachMedia(media: HTMLMediaElement) {
    this.media = media;
  }
  loadSource(url: string) {
    this.source = url;
  }
  recoverMediaError() {}
  destroy() {
    this.destroyed = true;
  }
  emit(event: string, data: unknown) {
    this.handlers.get(event)?.(event, data);
  }

  /** The manifest retry decision this instance was configured with. */
  shouldRetryManifest(count: number, code: number, isTimeout = false): boolean {
    const policy = this.config.manifestLoadPolicy as {
      default: {
        errorRetry: {
          maxNumRetry: number;
          shouldRetry: (
            config: { maxNumRetry: number },
            count: number,
            isTimeout: boolean,
            response: { code: number },
          ) => boolean;
        };
      };
    };
    const retry = policy.default.errorRetry;
    return retry.shouldRetry(retry, count, isTimeout, { code });
  }
}

/** The fatal error hls.js reports for a manifest the browser could not read (CORS, offline). */
export const BLOCKED_MANIFEST = {
  fatal: true,
  type: "networkError",
  details: "manifestLoadError",
  response: { code: 0, text: "" },
};
