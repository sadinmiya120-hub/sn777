import { setIsolatePlayerBalance, getFirestoreUserBalance } from "./callback.js";

const BIGBANG_LAUNCH_URL = "https://api.bigbangcasino.bet/api/v1/games/launch";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS }
  });
}

function resolveBigBangKey(env) {
  return String(
    (env && (
      env.BIGBANG_API_KEY ||
      env.BIGBANG_SANDBOX_KEY ||
      env.BIGBANG_KEY ||
      env.BIGBANG_SECRET_KEY ||
      env.BIGBANG_TOKEN ||
      env.NEXUSGGR_AGENT_TOKEN ||
      env.NEXUSGGR_SECRET_KEY
    )) ||
    (typeof __CF_BIGBANG_API_KEY__ !== "undefined" ? __CF_BIGBANG_API_KEY__ : "") ||
    (typeof __CF_NEXUS_AGENT_TOKEN__ !== "undefined" ? __CF_NEXUS_AGENT_TOKEN__ : "") ||
    ""
  ).trim();
}

function resolveBdtPerUsd(env) {
  const raw = Number(
    (env && env.BIGBANG_BDT_PER_USD) ||
    (typeof __CF_BIGBANG_BDT_PER_USD__ !== "undefined" ? __CF_BIGBANG_BDT_PER_USD__ : 120) ||
    120
  );
  return Number.isFinite(raw) && raw > 0 ? raw : 120;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const rawText = await request.text();
    const backendUrl = ((env && env.NEXUS_BACKEND_URL) || "").trim().replace(/\/+$/, "");
    if (backendUrl) {
      try {
        const fwd = await fetch(`${backendUrl}/api/nexus/launch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawText
        });
        const fwdText = await fwd.text();
        return new Response(fwdText, {
          status: fwd.status,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS }
        });
      } catch (_) {}
    }

    let body = {};
    try {
      body = rawText ? JSON.parse(rawText) : {};
    } catch (_) {
      body = {};
    }

    const providerCode = String(body.provider_code || "").trim();
    const provUpper = providerCode.toUpperCase();
    const gameCode = String(body.game_code ?? "").trim();
    if (!providerCode) {
      return jsonRes({ success: false, error: "provider_code is required" }, 400);
    }

    const apiKey = resolveBigBangKey(env);
    if (!apiKey) {
      return jsonRes({ success: false, error: "BigBang API key is not configured." }, 500);
    }
    if (!apiKey.startsWith("ek_test_")) {
      return jsonRes({ success: false, error: "Sandbox mode only is active; Live API keys are disabled." }, 403);
    }

    const rawUid = String(body.uid || "").trim();
    const rawUsername = String(body.username || "").trim();
    const isGeneric = (v) => !v || /^(guest_|anon_|user$|sn777_user$|sn777$|null$|undefined$|ব্যবহারকারী$|সম্পূর্ণ নাম$)/i.test(v);
    const preferredUser = !isGeneric(rawUid)
      ? rawUid
      : (!isGeneric(rawUsername) ? rawUsername : "");
    const cleanUser = preferredUser.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
    const userCode = cleanUser ? `sn_${cleanUser}`.slice(0, 64) : "demo_player_sn777";

    const rawBalStr = String(body.balance ?? body.client_balance ?? "").replace(/[^0-9.-]/g, "").trim();
    const parsedBal = rawBalStr !== "" ? Number(rawBalStr) : NaN;
    let targetBdt = Number.isFinite(parsedBal) && parsedBal >= 0 ? Number(parsedBal.toFixed(2)) : null;
    const bdtPerUsd = resolveBdtPerUsd(env);

    // Look up authoritative balance from Firestore so stale client caches never overwrite
    try {
      const fsBal = await getFirestoreUserBalance(cleanUser, true);
      if (fsBal !== null && Number.isFinite(fsBal)) {
        targetBdt = fsBal;
      }
    } catch (_) {}

    let effectiveBdt = targetBdt;
    let effectiveUsd = targetBdt !== null ? (Math.round((targetBdt / bdtPerUsd) * 100) / 100) : null;

    if (targetBdt !== null) {
      let shouldOverwrite = true;
      if (env && env.NEXUS_KV) {
        const [kvUsd, kvBdt, kvTs, kvClientBal] = await Promise.all([
          env.NEXUS_KV.get(`bb_usd:${userCode}`).catch(() => null),
          env.NEXUS_KV.get(`bal:${userCode}`).catch(() => null),
          env.NEXUS_KV.get(`bb_tx_ts:${userCode}`).catch(() => null),
          env.NEXUS_KV.get(`bb_client_bal:${userCode}`).catch(() => null)
        ]);
        const existingBdt = kvBdt !== null && Number.isFinite(Number(kvBdt)) ? Number(kvBdt) : null;
        const existingUsd = kvUsd !== null && Number.isFinite(Number(kvUsd)) ? Number(kvUsd) : null;
        const txTs = kvTs !== null && Number.isFinite(Number(kvTs)) ? Number(kvTs) : 0;
        const prevClientBal = kvClientBal !== null && Number.isFinite(Number(kvClientBal)) ? Number(kvClientBal) : null;
        const hasRecentTx = txTs > 0 && (Date.now() - txTs < 300000);
        const clientMatchesPreviousSeed = prevClientBal !== null && Math.abs(targetBdt - prevClientBal) < 0.01;

        if (hasRecentTx && (existingBdt !== null || existingUsd !== null) && (clientMatchesPreviousSeed || (existingBdt !== null && Math.abs(targetBdt - existingBdt) < 0.01))) {
          shouldOverwrite = false;
          effectiveBdt = existingBdt !== null
            ? existingBdt
            : Math.max(0, Math.round((existingUsd * bdtPerUsd) * 100) / 100);
          effectiveUsd = existingUsd !== null
            ? existingUsd
            : (Math.round((effectiveBdt / bdtPerUsd) * 100) / 100);
        }
      }

      if (shouldOverwrite) {
        effectiveUsd = Math.round((targetBdt / bdtPerUsd) * 100) / 100;
        effectiveBdt = targetBdt;
        setIsolatePlayerBalance(userCode, effectiveUsd, effectiveBdt);
        if (env && env.NEXUS_KV) {
          await Promise.all([
            env.NEXUS_KV.put(`bb_usd:${userCode}`, effectiveUsd.toFixed(2)),
            env.NEXUS_KV.put(`bal:${userCode}`, effectiveBdt.toFixed(2)),
            env.NEXUS_KV.put(`bb_client_bal:${userCode}`, targetBdt.toFixed(2))
          ]).catch(() => {});
        }
      } else {
        setIsolatePlayerBalance(userCode, effectiveUsd, effectiveBdt);
      }
    }

    let gameId = body.game_id !== undefined && body.game_id !== null && body.game_id !== ""
      ? Number(body.game_id)
      : NaN;
    if (!Number.isFinite(gameId) && /^\d+$/.test(gameCode)) {
      gameId = Number(gameCode);
    }

    if (!Number.isFinite(gameId) || gameId <= 0) {
      try {
        const url = new URL(request.url);
        const catReq = new Request(url.origin + "/data/nexusggr_catalog.json");
        const catRes = env && env.ASSETS ? await env.ASSETS.fetch(catReq) : await fetch(catReq);
        if (catRes && catRes.ok) {
          const catalog = await catRes.json();
          if (catalog && Array.isArray(catalog.games)) {
            const codeLower = gameCode.toLowerCase();
            let found = catalog.games.find((g) => {
              const sameProv = !provUpper || String(g.provider_code || "").toUpperCase() === provUpper;
              return sameProv && (
                String(g.id) === gameCode ||
                String(g.game_code || "").toLowerCase() === codeLower ||
                String(g.game_name || "").toLowerCase() === codeLower
              );
            });
            if (!found && codeLower) {
              found = catalog.games.find((g) =>
                String(g.id) === gameCode ||
                String(g.game_code || "").toLowerCase() === codeLower ||
                String(g.game_name || "").toLowerCase() === codeLower
              );
            }
            if (found) gameId = Number(found.id);
          }
        }
      } catch (_) {}
    }

    if (!Number.isFinite(gameId) || gameId <= 0) {
      return jsonRes({ success: false, error: "Game ID not found in BigBang Core catalog." }, 400);
    }

    const origin = String(request.headers.get("origin") || "").trim();
    const rawLang = String(body.lang || "en").trim().toLowerCase();
    const safeLang = rawLang === "bn" ? "en" : (rawLang || "en");

    const launchPayload = {
      game_id: Math.trunc(gameId),
      user_token: userCode,
      language: safeLang,
      ...(origin && /^https?:\/\//i.test(origin) ? { return_url: origin } : {})
    };

    const bbRes = await fetch(BIGBANG_LAUNCH_URL, {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "SN777-Portal/1.0"
      },
      body: JSON.stringify(launchPayload)
    });

    const bbRaw = await bbRes.text();
    let bbJson = null;
    try {
      bbJson = JSON.parse(bbRaw);
    } catch (_) {}

    if (bbRes.status >= 400 || !bbJson || !bbJson.success) {
      const msg = (bbJson && ((bbJson.error && bbJson.error.message) || bbJson.message || bbJson.msg)) || `BigBang launch HTTP ${bbRes.status}`;
      return jsonRes({ success: false, error: `BigBang (${bbRes.status}): ${msg}` }, bbRes.status >= 400 ? 400 : 500);
    }

    const launchUrl = bbJson.game_url || bbJson.launch_url || bbJson.url || (bbJson.data && bbJson.data.game_url);
    if (!launchUrl) {
      return jsonRes({ success: false, error: "BigBang launch response did not contain a game_url." }, 400);
    }

    const usdEquivalent = effectiveUsd !== null ? effectiveUsd.toFixed(2) : undefined;

    return jsonRes({
      success: true,
      launch_url: String(launchUrl),
      provider_code: provUpper,
      game_code: String(bbJson.game_name || gameCode || gameId),
      game_id: Number(bbJson.game_id || gameId),
      session_id: bbJson.session_id ? String(bbJson.session_id) : undefined,
      sandbox: true,
      user_code: userCode,
      walletMode: "seamless",
      balance: effectiveBdt !== null ? effectiveBdt : undefined,
      usdBalance: usdEquivalent,
      currency: "USD",
      bdtPerUsd,
      reservedBalance: 0,
      capped: false,
      baselineDebit: 0
    }, 200);
  } catch (err) {
    return jsonRes({
      success: false,
      error: (err && err.message) || "Launch failed"
    }, 500);
  }
}
