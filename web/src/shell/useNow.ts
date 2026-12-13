import { useEffect, useState } from "react";

/** Date.now(), refreshed every `everyMs`, so countdowns stay true without impure renders. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); }, everyMs);
    return () => { clearInterval(t); };
  }, [everyMs]);
  return now;
}
