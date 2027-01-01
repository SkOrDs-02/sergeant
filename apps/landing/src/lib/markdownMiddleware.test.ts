/** @status Active */
import { describe, expect, it } from "vitest";
import middleware from "../../middleware";

function request(path: string, accept?: string) {
  return new Request(`https://landing.example${path}`, {
    headers: accept === undefined ? undefined : { accept },
  });
}

describe("узгодження Markdown на лендінгу", () => {
  it.each([
    undefined,
    ";;, */*",
    "*/*",
    "text/html",
    "text/markdown-extra",
    'application/example; note="x,text/markdown"',
    "text/html, text/markdown;q=0.000",
    "text/markdown;q=unknown",
    "text/markdown;q=-0.2",
    "text/html;q=0.9, text/markdown;q=0.2",
    "text/*;q=0.9, text/markdown;q=0.2",
    "*/*;q=0.9, text/markdown;q=0.2",
  ])("лишає звичайну HTML-відповідь для Accept %s", (accept) => {
    const response = middleware(request("/", accept));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.has("x-middleware-rewrite")).toBe(false);
  });

  it.each([
    ["/", "text/markdown", "/index.md"],
    ["/guides/?from=test", "TEXT/MARKDOWN;Q=0.7", "/guides/index.md?from=test"],
    ["/guides", "text/html;q=0.3, text/markdown;q=0.7", "/guides/index.md"],
    [
      "/guides",
      "text/html;q=0.3, text/*;q=1, text/markdown;q=0.7",
      "/guides/index.md",
    ],
    ["/guides", "text/html, text/markdown", "/guides/index.md"],
    ["/guides", 'text/markdown; profile="a,b;c"; q=0.7', "/guides/index.md"],
  ])("віддає Markdown для %s з Accept %s", (path, accept, target) => {
    const response = middleware(request(path, accept));
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://landing.example${target}`,
    );
  });

  it("повертає справжній 404 у Markdown для невідомого маршруту", async () => {
    const response = middleware(request("/imported-missing", "text/markdown"));
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers.get("vary")).toBe("Accept");
    expect(await response.text()).toContain("/sitemap.xml");
  });
});
