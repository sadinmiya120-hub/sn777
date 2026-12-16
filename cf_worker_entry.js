import { onRequestGet as nexusGamesGet } from "./functions/api/nexus/games.js";
import { onRequestGet as nexusProvidersGet } from "./functions/api/nexus/providers.js";
import { onRequestPost as nexusSyncPost, onRequestOptions as nexusSyncOptions } from "./functions/api/nexus/sync.js";
import { onRequestPost as nexusLaunchPost, onRequestOptions as nexusLaunchOptions } from "./functions/api/nexus/launch.js";
import {
  onRequestPost as nexusTransferPost,
  onRequestGet as nexusTransferGet,
  onRequestOptions as nexusTransferOptions
} from "./functions/api/nexus/transfer-sync.js";
import {
  onRequestCallback as nexusSeamlessCallback,
  onRequestCallbackCheck as nexusCallbackCheck,
  onRequestUserBalance as nexusUserBalance,
  onRequestSyncBalance as nexusSyncBalance,
  onRequestWebhook as bigbangWebhook,
  onRequestBigBangUserData as bigbangUserData,
  onRequestBigBangBalanceChange as bigbangBalanceChange,
  onRequestOptions as callbackOptions,
  isSeamlessPayload
} from "./functions/api/nexus/callback.js";
import { onRequest as nextSerialHandler } from "./functions/api/next-serial.js";
import { onRequestPost as verifyPaymentPost } from "./functions/api/verify-payment.js";
import { onRequest as gopayProxyHandler } from "./functions/gopay_notify.php.js";

const SEAMLESS_CALLBACK_PATHS = new Set([
  "/api/nexus/callback",
  "/api/nexus/seamless",
  "/api/nexus/endpoint",
  "/api/seamless",
  "/api/nexus-callback",
  "/gold_api",
  "/api/gold_api"
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();
    const context = { request, env, ctx };

    if (pathname === "/api/bigbang/user-data" || pathname === "/api/wallet/user") {
      if (method === "OPTIONS") return callbackOptions();
      if (method === "GET") return bigbangUserData(context);
    }
    if (pathname === "/api/bigbang/balance-change") {
      if (method === "OPTIONS") return callbackOptions();
      if (method === "POST") return bigbangBalanceChange(context);
    }
    if (pathname === "/api/bigbang/webhook" || pathname === "/api/nexus/webhook" || pathname === "/api/webhook") {
      if (method === "OPTIONS") return callbackOptions();
      if (method === "POST") return bigbangWebhook(context);
    }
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
    if (pathname === "/api/nexus/callback-check" && method === "GET") {
      return nexusCallbackCheck(context);
    }
    if (pathname === "/api/user-balance" && method === "GET") {
      return nexusUserBalance(context);
    }
    if (pathname === "/api/sync-balance") {
      if (method === "OPTIONS" || method === "POST") return nexusSyncBalance(context);
    }
    if (SEAMLESS_CALLBACK_PATHS.has(pathname)) {
      return nexusSeamlessCallback(context);
    }
    if ((pathname === "/api" || pathname === "/") && method === "POST") {
      const cloned = request.clone();
      const body = await cloned.json().catch(() => null);
      if (isSeamlessPayload(body)) {
        return nexusSeamlessCallback(context);
      }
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

    if (pathname.startsWith("/functions/") || pathname.startsWith("/.env") || pathname === "/_worker.js") {
      return new Response("Not Found", { status: 404 });
    }

    const res = await env.ASSETS.fetch(request);
    if (res.status === 404 && !pathname.startsWith("/api/") && !pathname.includes(".")) {
      return env.ASSETS.fetch(new Request(url.origin + "/index.html", request));
    }
    return res;
  }
};
