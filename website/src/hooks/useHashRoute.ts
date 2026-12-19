import { useEffect, useState } from "react";

/** Reads the page id from a plain `#name` hash ("" means the home page). */
function readRoute(): string {
  return decodeURIComponent(window.location.hash.replace(/^#/, ""));
}

/**
 * Hash-based page routing: `#quick-start` shows the page with that id. Plain `#name` hashes work on any static
 * host (and in sandboxed previews) without server rewrites. Scrolls to the top whenever the page changes.
 */
export function useHashRoute(): string {
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    const onChange = (): void => {
      setRoute(readRoute());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return route;
}
