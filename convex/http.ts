import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { auth } from "./auth";
import { downloadGroupCalendar, serveAccountFeed } from "./calendarFiles";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({ pathPrefix: "/cal/s/", method: "GET", handler: downloadGroupCalendar });
http.route({ pathPrefix: "/cal/a/", method: "GET", handler: serveAccountFeed });

const sharePreview = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const shareToken = url.pathname.slice("/preview/".length);
  const preview = await ctx.runQuery(internal.player.sharePreview, {
    shareToken,
    requestedMonth: url.searchParams.get("month") ?? undefined,
  });
  const headers = { "Cache-Control": "no-store" };
  return preview
    ? Response.json(preview, { headers })
    : new Response(null, { status: 404, headers });
});

http.route({ pathPrefix: "/preview/", method: "GET", handler: sharePreview });

export default http;
