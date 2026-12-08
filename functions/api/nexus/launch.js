export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await request.json().catch(() => ({}));
    const providerCode = String(body.provider_code || "").trim().toUpperCase();
    const gameCode = String(body.game_code ?? "").trim();
    if (!providerCode) {
      return new Response(JSON.stringify({ success: false, error: "provider_code is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
      });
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

    const launchPayload = {
      method: "game_launch",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode,
      provider_code: providerCode,
      game_code: gameCode,
      lang: body.lang === "bn" ? "en" : (body.lang || "en")
    };

    const upstreamRes = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "SN777-Portal/1.0" },
      body: JSON.stringify(launchPayload)
    });

    const data = await upstreamRes.json();
    if (!data || data.status !== 1 || !data.launch_url) {
      return new Response(JSON.stringify({
        success: false,
        error: (data && (data.msg || data.message)) || "Game launch rejected by provider"
      }), {
        status: 400,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
      });
    }

    return new Response(JSON.stringify({
      success: true,
      launch_url: data.launch_url,
      provider_code: providerCode,
      game_code: gameCode,
      user_code: userCode,
      walletMode: "seamless"
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ success: false, error: err.message || "Launch failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
}
