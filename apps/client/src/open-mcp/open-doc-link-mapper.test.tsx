import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import {
  OPEN_BASE_GUIDE_URL,
  OPEN_MCP_GUIDE_URL,
  OpenDocLinkMapper,
} from "./open-doc-link-mapper.tsx";

const EXPECTED_GUIDE_URL =
  "https://github.com/StardustSorcery/open-docmost/blob/main/docs/guides/guide-open-mcp.md";
const EXPECTED_BASE_GUIDE_URL =
  "https://github.com/StardustSorcery/open-docmost/blob/main/docs/guides/guide-open-base.md";

describe("OpenDocLinkMapper", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  it("exports the canonical open-docmost MCP & Base guide URLs and renders null", () => {
    expect(OPEN_MCP_GUIDE_URL).toBe(EXPECTED_GUIDE_URL);
    expect(OPEN_BASE_GUIDE_URL).toBe(EXPECTED_BASE_GUIDE_URL);
    const { container } = render(<OpenDocLinkMapper />);
    expect(container.firstChild).toBeNull();
  });

  it("rewrites existing upstream Bases doc links (with or without trailing slash) on mount, dynamic mutation, and click fallback", async () => {
    document.body.innerHTML = `
      <div id="preexisting-bases">
        <a id="bases-guide" href="https://docmost.com/docs/user-guide/bases" target="_blank">Bases user guide</a>
        <a id="bases-guide-slash" href="https://docmost.com/docs/user-guide/bases/" target="_blank">Bases user guide slash</a>
        <a id="docs-bases" href="https://docmost.com/docs/bases">Bases docs</a>
        <a id="docs-bases-slash" href="https://docmost.com/docs/bases/">Bases docs slash</a>
      </div>
    `;

    render(<OpenDocLinkMapper />);

    expect(document.getElementById("bases-guide")?.getAttribute("href")).toBe(
      EXPECTED_BASE_GUIDE_URL,
    );
    expect(
      document.getElementById("bases-guide-slash")?.getAttribute("href"),
    ).toBe(EXPECTED_BASE_GUIDE_URL);
    expect(document.getElementById("docs-bases")?.getAttribute("href")).toBe(
      EXPECTED_BASE_GUIDE_URL,
    );
    expect(
      document.getElementById("docs-bases-slash")?.getAttribute("href"),
    ).toBe(EXPECTED_BASE_GUIDE_URL);

    // Dynamic MutationObserver insertion
    const dynamicBasesAnchor = document.createElement("a");
    dynamicBasesAnchor.id = "lazy-bases-doc";
    dynamicBasesAnchor.setAttribute(
      "href",
      "https://docmost.com/docs/user-guide/bases/",
    );
    document.body.appendChild(dynamicBasesAnchor);

    await waitFor(() => {
      expect(
        document.getElementById("lazy-bases-doc")?.getAttribute("href"),
      ).toBe(EXPECTED_BASE_GUIDE_URL);
    });

    // Synchronous click fallback
    const clickAnchor = document.createElement("a");
    clickAnchor.setAttribute("href", "https://example.com/placeholder");
    const span = document.createElement("span");
    span.textContent = "Bases guide";
    clickAnchor.appendChild(span);
    document.body.appendChild(clickAnchor);

    clickAnchor.setAttribute("href", "https://docmost.com/docs/bases");
    clickAnchor.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(span);

    expect(clickAnchor.getAttribute("href")).toBe(EXPECTED_BASE_GUIDE_URL);
  });

  it("rewrites existing upstream MCP doc links (with or without trailing slash) on mount", () => {
    document.body.innerHTML = `
      <div id="preexisting">
        <a id="user-guide" href="https://docmost.com/docs/user-guide/mcp" target="_blank">MCP documentation</a>
        <a id="user-guide-slash" href="https://docmost.com/docs/user-guide/mcp/" target="_blank">Learn more</a>
        <a id="docs-mcp" href="https://docmost.com/docs/mcp">MCP docs</a>
        <a id="docs-mcp-slash" href="https://docmost.com/docs/mcp/">MCP docs slash</a>
      </div>
    `;

    render(<OpenDocLinkMapper />);

    expect(document.getElementById("user-guide")?.getAttribute("href")).toBe(
      EXPECTED_GUIDE_URL,
    );
    expect(
      document.getElementById("user-guide-slash")?.getAttribute("href"),
    ).toBe(EXPECTED_GUIDE_URL);
    expect(document.getElementById("docs-mcp")?.getAttribute("href")).toBe(
      EXPECTED_GUIDE_URL,
    );
    expect(
      document.getElementById("docs-mcp-slash")?.getAttribute("href"),
    ).toBe(EXPECTED_GUIDE_URL);
  });

  it("rewrites dynamically mounted anchor elements for lazy-loaded settings views", async () => {
    render(<OpenDocLinkMapper />);

    // Simulate lazy-loaded /settings/ai/mcp and /settings/account/api-keys views
    const aiMcpSection = document.createElement("section");
    aiMcpSection.innerHTML = `
      <p>
        View the <a id="lazy-ai-mcp" href="https://docmost.com/docs/user-guide/mcp" target="_blank">open-docmost MCP documentation</a>.
      </p>
    `;
    document.body.appendChild(aiMcpSection);

    const apiKeysAnchor = document.createElement("a");
    apiKeysAnchor.id = "lazy-api-keys";
    apiKeysAnchor.setAttribute("href", "https://docmost.com/docs/mcp/");
    apiKeysAnchor.textContent = "Learn more";
    document.body.appendChild(apiKeysAnchor);

    await waitFor(() => {
      expect(document.getElementById("lazy-ai-mcp")?.getAttribute("href")).toBe(
        EXPECTED_GUIDE_URL,
      );
      expect(
        document.getElementById("lazy-api-keys")?.getAttribute("href"),
      ).toBe(EXPECTED_GUIDE_URL);
    });
  });

  it("rewrites upstream MCP doc href synchronously via delegated click safety fallback", () => {
    render(<OpenDocLinkMapper />);

    const anchor = document.createElement("a");
    anchor.setAttribute("href", "https://example.com/initial");
    const span = document.createElement("span");
    span.textContent = "MCP documentation";
    anchor.appendChild(span);
    document.body.appendChild(anchor);

    // Mutate href and click synchronously before any MutationObserver microtask flushes
    anchor.setAttribute("href", "https://docmost.com/docs/user-guide/mcp");
    anchor.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(span);

    expect(anchor.getAttribute("href")).toBe(EXPECTED_GUIDE_URL);
  });

  it("leaves unrelated external and internal links untouched", async () => {
    document.body.innerHTML = `
      <a id="integrations-doc" href="https://docmost.com/docs/self-hosting/integrations">Integrations</a>
      <a id="internal-mcp-route" href="/settings/ai/mcp">MCP Settings</a>
      <a id="external-other" href="https://example.com/docs/mcp">Other</a>
    `;

    render(<OpenDocLinkMapper />);

    const dynamicUnrelated = document.createElement("a");
    dynamicUnrelated.id = "dynamic-api-doc";
    dynamicUnrelated.setAttribute("href", "https://docmost.com/docs/api");
    document.body.appendChild(dynamicUnrelated);

    await Promise.resolve();

    expect(
      document.getElementById("integrations-doc")?.getAttribute("href"),
    ).toBe("https://docmost.com/docs/self-hosting/integrations");
    expect(
      document.getElementById("internal-mcp-route")?.getAttribute("href"),
    ).toBe("/settings/ai/mcp");
    expect(
      document.getElementById("external-other")?.getAttribute("href"),
    ).toBe("https://example.com/docs/mcp");
    expect(
      document.getElementById("dynamic-api-doc")?.getAttribute("href"),
    ).toBe("https://docmost.com/docs/api");
  });
});
