import { useEffect } from "react";

/** Sets the tab title for a brand page: "How it works · Warren", or just "Warren" on the front page. */
export function usePageTitle(title: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · Warren` : "Warren: walk into someone's code";
  }, [title]);
}
