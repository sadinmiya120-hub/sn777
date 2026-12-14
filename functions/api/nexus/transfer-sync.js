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

function resolveUserCode(body) {
  const direct = String(body.user_code || "").trim();
  if (direct && /^sn_[A-Za-z0-9_-]{2,45}$/.test(direct)) {
    return direct;
  }
  const rawUid = String(body.uid || "").trim();
  const rawUsername = String(body.username || "").trim();
  const isGeneric = (v) => !v || /^(guest_|anon_|user$|ব্যবহারকারী$|সম্পূর্ণ নাম$)/i.test(v);
  const preferredUser = !isGeneric(rawUid)
    ? rawUid
    : (!isGeneric(rawUsername) ? rawUsername : "");
  const cleanUser = preferredUser.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
  return cleanUser ? `sn_${cleanUser}`.slice(0, 48) : "";
}

async function parseBody(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch (_) {
    return {};
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await parseBody(request);
    const userCode = resolveUserCode(body);
    if (!userCode) {
      return jsonRes({ success: true, mode: "seamless", balance: null });
    }

    const agentCode = ((env && env.NEXUSGGR_AGENT_CODE) || (typeof __CF_NEXUS_AGENT_CODE__ !== "undefined" ? __CF_NEXUS_AGENT_CODE__ : "") || "test_demo").trim();
    const agentToken = ((env && env.NEXUSGGR_AGENT_TOKEN) || (typeof __CF_NEXUS_AGENT_TOKEN__ !== "undefined" ? __CF_NEXUS_AGENT_TOKEN__ : "") || "b947a3bc26ae0a10e79624243af90d8a").trim();
    const apiUrl = ((env && env.NEXUSGGR_API_URL) || (typeof __CF_NEXUS_API_URL__ !== "undefined" ? __CF_NEXUS_API_URL__ : "") || "https://api.nexusggr.dev").trim();
    if (!agentCode || !agentToken) {
      return jsonRes({ success: true, mode: "seamless", balance: null });
    }
    const isClose = Boolean(body.close);

    let info = await callNexus(apiUrl, {
      method: "money_info",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode
    });

    if (Number(info && info.code) === 7770415 || /seamless/i.test(String((info && info.msg) || ""))) {
      return jsonRes({ success: true, mode: "seamless", balance: null });
    }

    if (!info || info.status !== 1 || !info.user || info.user.balance === undefined || info.user.balance === null) {
      await sleep(520);
      info = await callNexus(apiUrl, {
        method: "money_info",
        agent_code: agentCode,
        agent_token: agentToken,
        user_code: userCode
      }).catch(() => null);
    }

    if (info && (Number(info.code) === 7770415 || /seamless/i.test(String(info.msg || "")))) {
      return jsonRes({ success: true, mode: "seamless", balance: null });
    }

    if (!info || info.status !== 1 || !info.user || info.user.balance === undefined || info.user.balance === null) {
      return jsonRes({
        success: true,
        mode: "transfer",
        balance: null,
        serverAuthority: false
      });
    }

    const rawBal = Number(info.user.balance);
    if (!Number.isFinite(rawBal)) {
      return jsonRes({
        success: true,
        mode: "transfer",
        balance: null,
        serverAuthority: false
      });
    }

    const curBal = Math.max(0, Number(rawBal.toFixed(2)));
    const totalDebit = Number(info.user.total_debit ?? 0) || 0;
    const totalCredit = Number(info.user.total_credit ?? 0) || 0;

    const baselineRaw = body.baselineDebit !== undefined && body.baselineDebit !== null && body.baselineDebit !== ""
      ? Number(body.baselineDebit)
      : NaN;
    const expectedRaw = body.expectedBalance !== undefined && body.expectedBalance !== null && body.expectedBalance !== ""
      ? Number(String(body.expectedBalance).replace(/,/g, ""))
      : NaN;

    const hasBaseline = Number.isFinite(baselineRaw);
    const hasExpected = Number.isFinite(expectedRaw);

    if (
      hasBaseline &&
      hasExpected &&
      ((curBal === 0 && expectedRaw > 0 && totalDebit <= baselineRaw) ||
        (curBal < expectedRaw && totalDebit <= baselineRaw && !isClose))
    ) {
      return jsonRes({
        success: true,
        mode: "transfer",
        balance: null,
        totalDebit,
        serverAuthority: false
      });
    }

    if (isClose && curBal >= 0.01) {
      const agentSign = `snw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await callNexus(apiUrl, {
        method: "user_withdraw",
        agent_code: agentCode,
        agent_token: agentToken,
        user_code: userCode,
        amount: curBal,
        agent_sign: agentSign
      }).catch(() => null);
    }

    return jsonRes({
      success: true,
      mode: "transfer",
      balance: curBal.toFixed(2),
      totalDebit,
      totalCredit,
      serverAuthority: true
    });
  } catch (err) {
    return jsonRes({
      success: false,
      error: (err && err.message) || "Transfer sync failed"
    }, 200);
  }
}

export async function onRequestGet() {
  return jsonRes({ success: true, mode: "transfer" });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
