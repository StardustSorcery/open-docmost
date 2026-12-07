import { useEffect } from "react";

export const OPEN_MCP_GUIDE_URL =
  "https://github.com/StardustSorcery/open-docmost/blob/main/docs/guides/guide-open-mcp.md";

const UPSTREAM_MCP_DOC_URLS = new Set([
  "https://docmost.com/docs/user-guide/mcp",
  "https://docmost.com/docs/mcp",
]);

function normalizeHref(href: string): string {
  return href.trim().replace(/\/+$/, "");
}

function rewriteAnchorIfNeeded(anchor: HTMLAnchorElement): void {
  const rawHref = anchor.getAttribute("href");
  if (!rawHref || rawHref === OPEN_MCP_GUIDE_URL) {
    return;
  }

  if (UPSTREAM_MCP_DOC_URLS.has(normalizeHref(rawHref))) {
    anchor.setAttribute("href", OPEN_MCP_GUIDE_URL);
  }
}

function rewriteAnchorsInSubtree(root: Element | Document): void {
  if (root instanceof HTMLAnchorElement) {
    rewriteAnchorIfNeeded(root);
  }

  const anchors = root.querySelectorAll("a[href]");
  for (const node of anchors) {
    if (node instanceof HTMLAnchorElement) {
      rewriteAnchorIfNeeded(node);
    }
  }
}

export function OpenDocLinkMapper() {
  useEffect(() => {
    if (typeof document === "undefined" || !document.body) {
      return;
    }

    rewriteAnchorsInSubtree(document.body);

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          if (addedNode instanceof Element) {
            rewriteAnchorsInSubtree(addedNode);
          }
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    const handleClickCapture = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) {
        return;
      }
      const anchor = event.target.closest("a[href]");
      if (anchor instanceof HTMLAnchorElement) {
        rewriteAnchorIfNeeded(anchor);
      }
    };

    document.addEventListener("click", handleClickCapture, true);

    return () => {
      observer.disconnect();
      document.removeEventListener("click", handleClickCapture, true);
    };
  }, []);

  return null;
}
