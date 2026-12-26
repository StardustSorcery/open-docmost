import { useContext, useMemo } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { UNSAFE_LocationContext } from "react-router-dom";
import { extractPageSlugId } from "@/lib/utils";
import type { ISharedPage } from "@/features/share/types/share.types";
import type { BasePublicAccessContext } from "../types/open-base.types";

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function normalizePublicAccessContext(
  context?: BasePublicAccessContext | null,
): BasePublicAccessContext | undefined {
  if (!context) {
    return undefined;
  }
  const shareId = context.shareId?.trim() || undefined;
  const spaceSlug = context.spaceSlug?.trim() || undefined;
  if (!shareId && !spaceSlug) {
    return undefined;
  }
  return {
    ...(shareId ? { shareId } : {}),
    ...(spaceSlug ? { spaceSlug } : {}),
  };
}

export function isPublicAccessContext(
  context?: BasePublicAccessContext | null,
): boolean {
  const normalized = normalizePublicAccessContext(context);
  return Boolean(normalized?.shareId || normalized?.spaceSlug);
}

/**
 * Auto-detects `{ shareId }` from `/share/:shareId/...` or `{ spaceSlug }` from
 * `/docs/:spaceSlug/...` pathname segments.
 */
export function detectPublicContextFromPathname(
  pathname: string,
): BasePublicAccessContext | undefined {
  if (!pathname) {
    return undefined;
  }

  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) {
    return undefined;
  }

  if (segments[0] === "share") {
    // `/share/:shareId/p/:pageSlug` or `/share/:shareId`
    // Note: `/share/p/:pageSlug` has `segments[1] === "p"` (no share key in path).
    if (segments[1] !== "p") {
      const shareId = safeDecodeSegment(segments[1]).trim();
      return shareId ? { shareId } : undefined;
    }
    return undefined;
  }

  if (segments[0] === "docs") {
    // `/docs/:spaceSlug` or `/docs/:spaceSlug/:pageSlug`
    const spaceSlug = safeDecodeSegment(segments[1]).trim();
    return spaceSlug ? { spaceSlug } : undefined;
  }

  return undefined;
}

/**
 * Resolves effective public access context from explicit prop, route pathname,
 * or cached share query (for `/share/p/:pageSlug` legacy links).
 */
export function resolvePublicAccessContext(
  explicit?: BasePublicAccessContext,
  pathname?: string,
  queryClient?: QueryClient,
): BasePublicAccessContext | undefined {
  const normalizedExplicit = normalizePublicAccessContext(explicit);
  if (normalizedExplicit) {
    return normalizedExplicit;
  }

  const effectivePathname =
    pathname ?? (typeof window !== "undefined" ? window.location.pathname : "");

  const detected = detectPublicContextFromPathname(effectivePathname);
  if (detected) {
    return detected;
  }

  // Fallback for `/share/p/:pageSlug` when SharedPage already loaded `["shares", { pageId }]`
  if (queryClient && effectivePathname) {
    const segments = effectivePathname.split("/").filter(Boolean);
    if (segments[0] === "share" && segments[1] === "p" && segments[2]) {
      const pageSlugId = extractPageSlugId(safeDecodeSegment(segments[2]));
      if (pageSlugId) {
        const cachedShare = queryClient.getQueryData<ISharedPage>([
          "shares",
          { pageId: pageSlugId },
        ]);
        const shareKey =
          cachedShare?.share?.key?.trim() || cachedShare?.share?.id?.trim();
        if (shareKey) {
          return { shareId: shareKey };
        }
      }
    }
  }

  return undefined;
}

/**
 * React hook resolving `BasePublicAccessContext` safely both inside and outside
 * React Router contexts (`<BrowserRouter>`, `<MemoryRouter>`, or bare tests).
 */
export function useResolvedPublicContext(
  explicit?: BasePublicAccessContext,
): BasePublicAccessContext | undefined {
  const locationContext = useContext(UNSAFE_LocationContext);
  const queryClient = useQueryClient();

  const routerPathname = locationContext?.location?.pathname;
  const windowPathname =
    typeof window !== "undefined" ? window.location.pathname : "";
  const activePathname = routerPathname ?? windowPathname;
  const explicitShareId = explicit?.shareId;
  const explicitSpaceSlug = explicit?.spaceSlug;

  return useMemo(
    () =>
      resolvePublicAccessContext(
        explicitShareId || explicitSpaceSlug
          ? { shareId: explicitShareId, spaceSlug: explicitSpaceSlug }
          : undefined,
        activePathname,
        queryClient,
      ),
    [explicitShareId, explicitSpaceSlug, activePathname, queryClient],
  );
}
