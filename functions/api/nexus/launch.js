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

function isRetryableNexus(result) {
  if (!result) return true;
  if (result.status === 429 || result.status === 502 || result.status === 503 || result.status === 504) return true;
  const d = result.data;
  if (!d) return result.isHtml;
  const codeNum = Number(d.code);
  const msgStr = String(d.msg || d.message || "");
  return codeNum === 7770429 || /rate\s*limit|too\s*many|try\s*again/i.test(msgStr);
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

  for (let retryIdx = 0; retryIdx < 2 && isRetryableNexus(result); retryIdx++) {
    await sleep(retryIdx === 0 ? 520 : 1050);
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
    const isGeneric = (v) => !v || /^(guest_|anon_|user$|ব্যবহারকারী$|সম্পূর্ণ নাম$)/i.test(v);
    const preferredUser = !isGeneric(rawUid)
      ? rawUid
      : (!isGeneric(rawUsername) ? rawUsername : "");
    const cleanUser = preferredUser.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
    const userCode = cleanUser ? `sn_${cleanUser}`.slice(0, 48) : "demo_player_sn777";

    const agentCode = ((env && env.NEXUSGGR_AGENT_CODE) || (typeof __CF_NEXUS_AGENT_CODE__ !== "undefined" ? __CF_NEXUS_AGENT_CODE__ : "") || "test_demo").trim();
    const agentToken = ((env && env.NEXUSGGR_AGENT_TOKEN) || (typeof __CF_NEXUS_AGENT_TOKEN__ !== "undefined" ? __CF_NEXUS_AGENT_TOKEN__ : "") || "b947a3bc26ae0a10e79624243af90d8a").trim();
    const apiUrl = ((env && env.NEXUSGGR_API_URL) || (typeof __CF_NEXUS_API_URL__ !== "undefined" ? __CF_NEXUS_API_URL__ : "") || "https://api.nexusggr.dev").trim();
    if (!agentCode || !agentToken) {
      return jsonRes({ success: false, error: "NexusGGR server credentials are not configured." }, 500);
    }

    const rawBalStr = String(body.balance ?? body.client_balance ?? "").replace(/,/g, "").trim();
    const parsedBal = rawBalStr !== "" ? Number(rawBalStr) : NaN;
    const targetBalance = Number.isFinite(parsedBal) && parsedBal >= 0 ? Number(parsedBal.toFixed(2)) : NaN;

    let walletMode = "seamless";
    let userEnsured = false;
    let syncedBalance = Number.isFinite(targetBalance) ? targetBalance : null;
    let baselineDebit = 0;
    let baselineCredit = 0;

    if (Number.isFinite(targetBalance)) {
      let mi = await callNexus(apiUrl, {
        method: "money_info",
        agent_code: agentCode,
        agent_token: agentToken,
        user_code: userCode
      });

      const isSeamlessInfo = (res) => Number(res && res.code) === 7770415 || /seamless/i.test(String((res && res.msg) || ""));

      if (isSeamlessInfo(mi)) {
        walletMode = "seamless";
      } else {
        let createdRes = null;
        if (!mi || mi.status !== 1 || !mi.user || mi.user.balance === undefined) {
          await sleep(300);
          createdRes = await callNexus(apiUrl, {
            method: "user_create",
            agent_code: agentCode,
            agent_token: agentToken,
            user_code: userCode
          }).catch(() => null);
          if (isSeamlessInfo(createdRes)) {
            walletMode = "seamless";
          } else {
            userEnsured = Boolean(createdRes && (createdRes.status === 1 || Number(createdRes.code) === 7770002));
            await sleep(450);
            mi = await callNexus(apiUrl, {
              method: "money_info",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode
            }).catch(() => null);
          }
        }

        if (!isSeamlessInfo(mi) && !isSeamlessInfo(createdRes)) {
          let current = NaN;
          if (mi && mi.status === 1 && mi.user && mi.user.balance !== undefined) {
            current = Number(mi.user.balance);
            baselineDebit = Number(mi.user.total_debit ?? 0) || 0;
            baselineCredit = Number(mi.user.total_credit ?? 0) || 0;
            userEnsured = true;
          } else if (createdRes && (createdRes.status === 1 || Number(createdRes.code) === 7770002) && createdRes.user_balance !== undefined) {
            current = Number(createdRes.user_balance);
            userEnsured = true;
          }

          if (!Number.isFinite(current)) {
            return jsonRes({
              success: false,
              error: (mi && (mi.msg || mi.message)) || "NexusGGR wallet could not be verified"
            }, 400);
          }

          walletMode = "transfer";
          const diff = Number((targetBalance - current).toFixed(2));
          const agentSign = `sn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

          if (diff >= 0.01) {
            const depRes = await callNexus(apiUrl, {
              method: "user_deposit",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode,
              amount: diff,
              agent_sign: agentSign
            });
            if (isSeamlessInfo(depRes)) {
              walletMode = "seamless";
            } else if (!depRes || depRes.status !== 1 || depRes.user_balance === undefined) {
              return jsonRes({
                success: false,
                error: (depRes && (depRes.msg || depRes.message)) || "মূল ব্যালেন্স গেমে ট্রান্সফার করা যায়নি।"
              }, 400);
            } else {
              syncedBalance = Number(Number(depRes.user_balance).toFixed(2));
            }
          } else if (diff <= -0.01) {
            const wdRes = await callNexus(apiUrl, {
              method: "user_withdraw",
              agent_code: agentCode,
              agent_token: agentToken,
              user_code: userCode,
              amount: Number(Math.abs(diff).toFixed(2)),
              agent_sign: agentSign
            });
            if (isSeamlessInfo(wdRes)) {
              walletMode = "seamless";
            } else if (!wdRes || wdRes.status !== 1 || wdRes.user_balance === undefined) {
              return jsonRes({
                success: false,
                error: (wdRes && (wdRes.msg || wdRes.message)) || "মূল ব্যালেন্স সমন্বয় করা যায়নি।"
              }, 400);
            } else {
              syncedBalance = Number(Number(wdRes.user_balance).toFixed(2));
            }
          } else {
            syncedBalance = Number(current.toFixed(2));
          }
        }
      }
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
      walletMode,
      balance: syncedBalance !== null ? Number(syncedBalance.toFixed(2)) : undefined,
      baselineDebit,
      baselineCredit
    }, 200);
  } catch (err) {
    return jsonRes({
      success: false,
      error: (err && err.message) || "Launch failed"
    }, 500);
  }
}
