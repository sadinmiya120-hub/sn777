import { onRequestGet as nexusGamesGet } from "./functions/api/nexus/games.js";
import { onRequestGet as nexusProvidersGet } from "./functions/api/nexus/providers.js";
import { onRequestPost as nexusSyncPost, onRequestOptions as nexusSyncOptions } from "./functions/api/nexus/sync.js";
import { onRequestPost as nexusLaunchPost, onRequestOptions as nexusLaunchOptions } from "./functions/api/nexus/launch.js";
import {
  onRequestPost as nexusTransferPost,
  onRequestGet as nexusTransferGet,
  onRequestOptions as nexusTransferOptions
} from "./functions/api/nexus/transfer-sync.js";
import { onRequest as nextSerialHandler } from "./functions/api/next-serial.js";
import { onRequestPost as verifyPaymentPost } from "./functions/api/verify-payment.js";
import { onRequest as gopayProxyHandler } from "./functions/gopay_notify.php.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();
    const context = { request, env, ctx };

    if (pathname === "/api/nexus/games" && method === "GET") {
      return nexusGamesGet(context);
    }
    if (pathname === "/api/nexus/providers" && method === "GET") {
      return nexusProvidersGet(context);
    }
    if (pathname === "/api/nexus/sync") {
      if (method === "OPTIONS") return nexusSyncOptions(context);
      if (method === "POST") return nexusSyncPost(context);
    }
    if (pathname === "/api/nexus/launch") {
      if (method === "OPTIONS") return nexusLaunchOptions(context);
      if (method === "POST") return nexusLaunchPost(context);
      return new Response(JSON.stringify({ success: false, error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
      });
    }
    if (pathname === "/api/nexus/transfer-sync") {
      if (method === "OPTIONS") return nexusTransferOptions(context);
      if (method === "POST") return nexusTransferPost(context);
      if (method === "GET") return nexusTransferGet(context);
    }
    if (pathname === "/api/next-serial") {
      return nextSerialHandler(context);
    }
    if (pathname === "/api/verify-payment" && method === "POST") {
      return verifyPaymentPost(context);
    }
    if (
      pathname === "/gopay_notify.php" ||
      pathname === "/callback.php" ||
      pathname === "/notify.php" ||
      pathname === "/gopay_callback.php" ||
      pathname === "/gopay_pay.php" ||
      pathname === "/pay.php"
    ) {
      return gopayProxyHandler(context);
    }

    if (pathname.startsWith("/functions/") || pathname.startsWith("/.env")) {
      return new Response("Not Found", { status: 404 });
    }

    const res = await env.ASSETS.fetch(request);
    if (res.status === 404 && !pathname.startsWith("/api/") && !pathname.includes(".")) {
      return env.ASSETS.fetch(new Request(url.origin + "/index.html", request));
    }
    return res;
  }
};
