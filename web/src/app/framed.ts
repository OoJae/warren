// Inside another page's frame, Warren is look-only (docs/design-web.md §3.12):
// a frame can overlay or steer clicks (clickjacking), and a click here can
// sign. Hosts also send frame-ancestors 'none' and X-Frame-Options: DENY;
// this covers hosts that do not.

function isFramed(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    // a cross-origin parent throws on access: that is a frame too
    return true;
  }
}

export const framed: boolean = typeof window !== "undefined" && isFramed();

export const FRAMED_MESSAGE = "Warren does not play inside another page: a frame can trick your clicks. Open it in its own tab to play.";
