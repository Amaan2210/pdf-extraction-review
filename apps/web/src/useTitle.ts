import { useEffect } from "react";

const APP = "Document review";

/** The browser tab's title: the page's own name first, so tabs can be told apart. */
export const tabTitle = (page: string | null) => (page ? `${page} · ${APP}` : APP);

export function useTitle(page: string | null) {
  useEffect(() => {
    document.title = tabTitle(page);
  }, [page]);
}
