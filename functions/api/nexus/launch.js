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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callNexus(apiUrl, payload) {
  const tryPost = async (url) => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "SN777-Portal/1.0"
      },
      body: JSON.stringify(payload)
    });
    const raw = await res.text();
    const isHtml = res.status >= 400 && /<!DOCTYPE html|<html|Cloudflare/i.test(raw);
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch (_) {}
    return { status: res.status, isHtml, data, raw };
  };

  let result = await tryPost(apiUrl);
  if ((result.isHtml || result.status === 429 || result.status >= 500) && apiUrl.includes("api.nexusggr.dev")) {
    const fallback = await tryPost("https://api.nexusggr.com");
    if (fallback.data && (fallback.data.status === 1 || fallback.status < 400)) {
      result = fallback;
    } else if (result.isHtml && fallback.data) {
      result = fallback;
    }
  }

  // Retry once on NexusGGR Rate Limit Error (7770429) or HTTP 429/502/503
  if (
    (result.data && Number(result.data.code) === 7770429) ||
    result.status === 429 ||
    result.status === 502 ||
    result.status === 503
  ) {
    await sleep(480);
    const retry = await tryPost(apiUrl);
    if (retry.data || retry.status < 400) {
      result = retry;
    }
  }

  if (!result.data) {
    throw new Error(
      result.isHtml
        ? `NexusGGR API blocked by upstream proxy (HTTP ${result.status}).`
        : `NexusGGR API (HTTP ${result.status}) returned invalid response.`
    );
  }
  return result.data;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await request.json().catch(() => ({}));
    const providerCode = String(body.provider_code || "").trim().toUpperCase();
    const gameCode = String(body.game_code ?? "").trim();
    if (!providerCode) {
      return jsonRes({ success: false, error: "provider_code is required" }, 400);
    }

    const rawUid = String(body.uid || "").trim();
    const rawUsername = String(body.username || "").trim();
    const preferredUser = (rawUid && !rawUid.startsWith("guest_") && !rawUid.startsWith("anon_"))
      ? rawUid
      : (rawUsername || "demo_player_sn777");
    const cleanUser = preferredUser.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
    const userCode = `sn_${cleanUser || "player"}`.slice(0, 48);

    const agentCode = (env && env.NEXUSGGR_AGENT_CODE) || "test_demo";
    const agentToken = (env && env.NEXUSGGR_AGENT_TOKEN) || "8ddffe7b33f270be5248f3ef3d8d25dd";
    const apiUrl = (env && env.NEXUSGGR_API_URL) || "https://api.nexusggr.dev";

    // Sync transfer balance if numeric balance provided (avoid unnecessary user_create call if user exists)
    const targetBalance = Number(String(body.balance ?? "").replace(/,/g, ""));
    let walletMode = "seamless";
    let userEnsured = false;

    if (Number.isFinite(targetBalance) && targetBalance >= 0) {
      try {
        let mi = await callNexus(apiUrl, {
          method: "money_info",
          agent_code: agentCode,
          agent_token: agentToken,
          user_code: userCode
        });

        const isSeamless = Number(mi && mi.code) === 7770415 || /seamless/i.test(String((mi && mi.msg) || ""));
        if (!isSeamless && (!mi || mi.status !== 1 || !mi.user || mi.user.balance === undefined)) {
          await callNexus(apiUrl, {
            method: "user_create",
            agent_code: agentCode,
            agent_token: agentToken,
            user_code: userCode
          }).catch(() => null);
          userEnsured = true;
          mi = await callNexus(apiUrl, {
            method: "money_info",
            agent_code: agentCode,
            agent_token: agentToken,
            user_code: userCode
          }).catch(() => null);
        }

        if (mi && mi.status === 1 && mi.user && mi.user.balance !== undefined) {
          walletMode = "transfer";
          userEnsured = true;
          const current = Number(mi.user.balance) || 0;
          const diff = Number((targetBalance - current).toFixed(2));
          const agentSign = `sn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          if (diff > 0.01) {
            await callNexus(apiUrl, {
              method: "user_deposit",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode,
              amount: diff,
              agent_sign: agentSign
            }).catch(() => null);
          } else if (diff < -0.01) {
            await callNexus(apiUrl, {
              method: "user_withdraw",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode,
              amount: Math.abs(diff),
              agent_sign: agentSign
            }).catch(() => null);
          }
        }
      } catch (_) {}
    }

    const launchPayload = {
      method: "game_launch",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode,
      provider_code: providerCode,
      game_code: gameCode,
      lang: body.lang === "bn" ? "en" : (body.lang || "en")
    };

    let launchData = await callNexus(apiUrl, launchPayload);

    // If user didn't exist yet (no numeric balance path), create lazily and retry once
    if (
      !userEnsured &&
      launchData &&
      launchData.status !== 1 &&
      (Number(launchData.code) === 7770001 || /invalid_user|user.*not.*exist|not.*found/i.test(String(launchData.msg || "")))
    ) {
      await callNexus(apiUrl, {
        method: "user_create",
        agent_code: agentCode,
        agent_token: agentToken,
        user_code: userCode
      }).catch(() => null);
      launchData = await callNexus(apiUrl, launchPayload);
    }

    if (!launchData || launchData.status !== 1 || !launchData.launch_url) {
      return jsonRes({
        success: false,
        error: (launchData && (launchData.msg || launchData.message)) || "Game launch rejected by provider",
        code: launchData ? launchData.code : undefined
      }, 400);
    }

    return jsonRes({
      success: true,
      launch_url: launchData.launch_url,
      provider_code: providerCode,
      game_code: gameCode,
      user_code: userCode,
      walletMode
    }, 200);
  } catch (err) {
    return jsonRes({
      success: false,
      error: (err && err.message) || "Launch failed"
    }, 500);
  }
}
