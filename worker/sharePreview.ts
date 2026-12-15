import { isValidMonth } from "../shared/dates";
import { SHARE_TOKEN_LENGTH } from "../shared/randomToken";

const shareLink = new RegExp(`^/s/([A-Za-z0-9_-]{${SHARE_TOKEN_LENGTH}})/?$`);

export function previewTarget(request: Request, url: URL, site: string) {
  if (request.method !== "GET" || request.headers.get("sec-fetch-mode") === "navigate") return null;
  if (/^\/g\/[^/]+\/?$/.test(url.pathname)) return "dashboard";
  const token = shareLink.exec(url.pathname)?.[1];
  if (!token) return null;
  const target = new URL(`/preview/${token}`, site);
  const month = url.searchParams.get("month");
  if (month && isValidMonth(month)) target.searchParams.set("month", month);
  return target;
}

async function previewTags(target: URL | "dashboard", origin: string) {
  if (target === "dashboard") {
    return tagsFor(
      origin,
      "Private GM dashboard",
      "For players, copy the player link from the group header.",
    );
  }
  try {
    const response = await fetch(new Request(target, { signal: AbortSignal.timeout(1000) }));
    if (!response.ok) return "";
    const preview = (await response.json()) as { name?: unknown; description?: unknown };
    if (typeof preview.name !== "string" || typeof preview.description !== "string") return "";
    return tagsFor(origin, preview.name, preview.description);
  } catch {
    return "";
  }
}

function tagsFor(origin: string, name: string, summary: string) {
  const title = escapeHtml(name);
  const description = escapeHtml(summary);
  const image = `${origin}/apple-touch-icon.png`;
  return `<meta property="og:type" content="website">
      <meta property="og:site_name" content="Next Session">
      <meta property="og:title" content="${title}">
      <meta property="og:description" content="${description}">
      <meta property="og:image" content="${image}">
      <meta name="twitter:card" content="summary">
      <meta name="twitter:title" content="${title}">
      <meta name="twitter:description" content="${description}">
      <meta name="twitter:image" content="${image}">
      <meta name="description" content="${description}">`;
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export async function withPreview(
  shell: Promise<Response>,
  target: URL | "dashboard",
  origin: string,
) {
  const [response, tags] = await Promise.all([shell, previewTags(target, origin)]);
  if (!response.ok || !tags) return response;
  const html = await response.text();
  return new Response(
    html.replace("</head>", () => `${tags}</head>`),
    {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    },
  );
}
