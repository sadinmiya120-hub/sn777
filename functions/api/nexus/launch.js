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
    const isHtml = res.status === 403 && /<!DOCTYPE html|<html|Cloudflare/i.test(raw);
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch (_) {}
    return { status: res.status, isHtml, data, raw };
  };

  let result = await tryPost(apiUrl);
  if (result.isHtml && apiUrl.includes("api.nexusggr.dev")) {
    result = await tryPost("https://api.nexusggr.com");
  }
  if (!result.data) {
    throw new Error(
      result.isHtml
        ? "NexusGGR API temporarily blocked by upstream Cloudflare (403)."
        : `NexusGGR API (${result.status}) returned invalid response.`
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
    const userCode = `sn_${preferredUser}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48);

    const agentCode = (env && env.NEXUSGGR_AGENT_CODE) || "test_demo";
    const agentToken = (env && env.NEXUSGGR_AGENT_TOKEN) || "8ddffe7b33f270be5248f3ef3d8d25dd";
    const apiUrl = (env && env.NEXUSGGR_API_URL) || "https://api.nexusggr.dev";

    // Ensure user exists on NexusGGR
    try {
      await callNexus(apiUrl, {
        method: "user_create",
        agent_code: agentCode,
        agent_token: agentToken,
        user_code: userCode
      });
    } catch (_) {}

    // Sync transfer balance if numeric balance provided
    const targetBalance = Number(String(body.balance ?? "").replace(/,/g, ""));
    let walletMode = "seamless";
    if (Number.isFinite(targetBalance) && targetBalance >= 0) {
      try {
        const mi = await callNexus(apiUrl, {
          method: "money_info",
          agent_code: agentCode,
          agent_token: agentToken,
          user_code: userCode
        });
        if (mi && mi.status === 1 && mi.user && mi.user.balance !== undefined) {
          walletMode = "transfer";
          const current = Number(mi.user.balance) || 0;
          const diff = Number((targetBalance - current).toFixed(2));
          if (diff > 0.01) {
            await callNexus(apiUrl, {
              method: "user_deposit",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode,
              amount: diff
            });
          } else if (diff < -0.01) {
            await callNexus(apiUrl, {
              method: "user_withdraw",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode,
              amount: Math.abs(diff)
            });
          }
        }
      } catch (_) {}
    }

    const launchData = await callNexus(apiUrl, {
      method: "game_launch",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode,
      provider_code: providerCode,
      game_code: gameCode,
      lang: body.lang === "bn" ? "en" : (body.lang || "en")
    });

    if (!launchData || launchData.status !== 1 || !launchData.launch_url) {
      return jsonRes({
        success: false,
        error: (launchData && (launchData.msg || launchData.message)) || "Game launch rejected by provider"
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
