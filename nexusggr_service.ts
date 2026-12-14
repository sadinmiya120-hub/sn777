import fs from "fs";
import path from "path";
import https from "https";

export interface NexusProvider {
  id: number;
  code: string;
  name: string;
  type: string;
  status: number;
  gameCount: number;
}

export interface NexusGame {
  id: number;
  game_code: string;
  game_name: string;
  provider_code: string;
  provider_name: string;
  type: string;
  banner: string;
  portrait: string;
  landscape: string;
}

export interface NexusCatalog {
  syncedAt: string;
  providers: NexusProvider[];
  games: NexusGame[];
}

const CATALOG_FILE = path.join(process.cwd(), "data", "nexusggr_catalog.json");
const PUBLIC_CATALOG_FILE = path.join(process.cwd(), "public", "data", "nexusggr_catalog.json");
const SPRIBE_FIXED_SLUGS = new Set(["aviator", "mines", "dice", "goal", "hi-lo", "hotline", "keno", "mini-roulette", "plinko"]);
const createdUsersCache = new Set<string>();
let seamlessModeDetectedUntil = 0;
function markSeamlessMode() {
  seamlessModeDetectedUntil = Date.now() + 15000;
}
let memoryCatalog: NexusCatalog | null = null;
let syncInProgress: Promise<NexusCatalog> | null = null;

function loadEnvFromDiskIfMissing() {
  try {
    const envPath = path.join(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      let v = trimmed.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (k) {
        process.env[k] = v;
      }
    }
  } catch (err) {
    console.warn("[NexusGGR] Failed reading .env:", (err as Error)?.message);
  }
}

export function getNexusConfig() {
  loadEnvFromDiskIfMissing();
  const apiUrl = (process.env.NEXUSGGR_API_URL || "https://api.nexusggr.dev").trim();
  const agentCode = (process.env.NEXUSGGR_AGENT_CODE || "").trim();
  const agentToken = (process.env.NEXUSGGR_AGENT_TOKEN || "").trim();
  const secretKey = (process.env.NEXUSGGR_SECRET_KEY || "").trim();

  if (!agentCode || !agentToken) {
    throw new Error("NexusGGR server credentials are not configured.");
  }
  const parsed = new URL(apiUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("NexusGGR API URL must use HTTPS.");
  }
  return { apiUrl, agentCode, agentToken, secretKey };
}

function postToUrlIPv4(targetUrl: string, payload: Record<string, any>, timeoutMs = 15000): Promise<{ statusCode: number; raw: string }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      targetUrl,
      {
        method: "POST",
        family: 4,
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "SN777-Portal/1.0",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: timeoutMs
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          resolve({ statusCode: res.statusCode || 200, raw });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("NexusGGR request timed out"));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function postNexusIPv4(payload: Record<string, any>, timeoutMs = 15000): Promise<any> {
  const { apiUrl } = getNexusConfig();

  const executePost = async (): Promise<{ statusCode: number; raw: string }> => {
    let { statusCode, raw } = await postToUrlIPv4(apiUrl, payload, timeoutMs);
    const isCloudflareHtml = statusCode === 403 && /<!DOCTYPE html|<html|Cloudflare/i.test(raw);
    if (isCloudflareHtml && apiUrl.includes("api.nexusggr.dev")) {
      try {
        const fallback = await postToUrlIPv4("https://api.nexusggr.com", payload, timeoutMs);
        if (fallback.statusCode < 400 || fallback.raw.trim().startsWith("{")) {
          statusCode = fallback.statusCode;
          raw = fallback.raw;
        }
      } catch {
        // Keep original response if fallback fails
      }
    }
    return { statusCode, raw };
  };

  let { statusCode, raw } = await executePost();

  const isRetryable = (sc: number, bodyRaw: string): boolean => {
    if (sc === 429 || sc === 502 || sc === 503 || sc === 504) return true;
    try {
      const parsed = JSON.parse(bodyRaw);
      const codeNum = Number(parsed?.code);
      const msgStr = String(parsed?.msg || parsed?.message || "");
      return codeNum === 7770429 || /rate\s*limit|too\s*many|try\s*again/i.test(msgStr);
    } catch {
      return false;
    }
  };

  for (let retryIdx = 0; retryIdx < 2 && isRetryable(statusCode, raw); retryIdx++) {
    await sleep(retryIdx === 0 ? 550 : 1100);
    const retried = await executePost();
    if (retried.raw && (retried.statusCode < 400 || statusCode >= 400)) {
      statusCode = retried.statusCode;
      raw = retried.raw;
    }
  }

  if (statusCode >= 400) {
    try {
      const errJson = JSON.parse(raw);
      const errDetail = errJson?.message || errJson?.msg || errJson?.code;
      if (errDetail) {
        throw new Error(`NexusGGR API (${statusCode}): ${errDetail}`);
      }
    } catch (parseErr: any) {
      if (parseErr?.message?.startsWith("NexusGGR API (")) {
        throw parseErr;
      }
    }
    if (/<!DOCTYPE html|<html|Cloudflare/i.test(raw)) {
      throw new Error("NexusGGR API endpoint blocked server IP (Cloudflare 403). Please whitelist the server IP or use your active production NexusGGR endpoint/agent.");
    }
    throw new Error(`NexusGGR HTTP ${statusCode}`);
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON response from NexusGGR API");
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getCachedNexusCatalog(forceDiskRefresh = false): NexusCatalog | null {
  if (!forceDiskRefresh && memoryCatalog && memoryCatalog.games.length > 0) {
    return memoryCatalog;
  }
  try {
    for (const filePath of [CATALOG_FILE, PUBLIC_CATALOG_FILE]) {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (parsed && Array.isArray(parsed.providers) && Array.isArray(parsed.games) && parsed.games.length > 0) {
          memoryCatalog = parsed;
          return memoryCatalog;
        }
      }
    }
  } catch (err) {
    console.warn("[NexusGGR] Failed reading cached catalog:", (err as Error)?.message);
  }
  return memoryCatalog && memoryCatalog.games.length > 0 ? memoryCatalog : null;
}

export async function syncNexusCatalog(): Promise<NexusCatalog> {
  if (syncInProgress) return syncInProgress;

  syncInProgress = (async () => {
    const { agentCode, agentToken } = getNexusConfig();
    const provRes = await postNexusIPv4({
      method: "provider_list",
      agent_code: agentCode,
      agent_token: agentToken
    });

    if (provRes?.status !== 1 || !Array.isArray(provRes.providers)) {
      throw new Error(provRes?.msg || "Failed to load NexusGGR providers");
    }

    const activeProvidersRaw = provRes.providers.filter((p: any) => Number(p?.status) === 1 && p?.code);
    const dedupGames = new Map<string, NexusGame>();
    const providersWithCounts: NexusProvider[] = [];

    for (let i = 0; i < activeProvidersRaw.length; i++) {
      const p = activeProvidersRaw[i];
      let gameRes: any = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        await sleep(attempt === 0 ? 600 : 1200 * attempt);
        try {
          gameRes = await postNexusIPv4({
            method: "game_list",
            agent_code: agentCode,
            agent_token: agentToken,
            provider_code: String(p.code).trim()
          });
          if (gameRes && gameRes.status === 1 && Array.isArray(gameRes.games)) {
            break;
          }
        } catch {
          // retry on transient / rate-limit error
        }
      }

      const rawGames = Array.isArray(gameRes?.games) ? gameRes.games : [];
      let activeForProvider = 0;
      for (const g of rawGames) {
        if (Number(g?.status) !== 1) continue;
        const pCode = String(p.code).trim();
        const gCode = g?.game_code !== undefined && g?.game_code !== null ? String(g.game_code).trim() : "";
        const gName = String(g?.game_name || p.name || pCode).trim();
        if (!gName) continue;

        const dedupKey = `${pCode}::${gCode || gName.toLowerCase()}`;
        if (!dedupGames.has(dedupKey)) {
          let portrait = String(g?.banners?.portrait || g?.banner || "").trim();
          let landscape = String(g?.banners?.landscape || g?.banner || portrait).trim();
          let banner = portrait || landscape || "";
          const upperProv = pCode.toUpperCase();
          if (gCode === "vs10swtbnz" || gName.toLowerCase() === "sweet bonanza pop") {
            banner = "/assets/banners/sweet_bonanza_pop_thumb.jpg";
            portrait = "/assets/banners/sweet_bonanza_pop_thumb.jpg";
            landscape = "/assets/banners/sweet_bonanza_pop_pp.png";
          } else if (upperProv === "INOUT" && (gCode === "chicken-road-bonus" || gName.toLowerCase() === "chicken road bonus")) {
            banner = "/assets/banners/chicken_road_bonus.jpg";
            portrait = "/assets/banners/chicken_road_bonus.jpg";
            landscape = "/assets/banners/chicken_road_bonus.jpg";
          } else if (upperProv === "SPRIBE" && gCode === "pilot-chicken") {
            banner = "/assets/banners/pilot_chicken.png";
            portrait = "/assets/banners/pilot_chicken.png";
            landscape = "/assets/banners/pilot_chicken.png";
          } else if (upperProv === "SPRIBE" && SPRIBE_FIXED_SLUGS.has(gCode)) {
            banner = `https://cdn-img.wkuytxcg8.com/img/sp/600x800/${gCode}.webp`;
            portrait = `https://cdn-img.wkuytxcg8.com/img/sp/600x800/${gCode}.webp`;
            landscape = `https://cdn-img.wkuytxcg8.com/img/sp/800x600/${gCode}.webp`;
          }
          dedupGames.set(dedupKey, {
            id: Number(g?.id || 0),
            game_code: gCode,
            game_name: gName,
            provider_code: pCode,
            provider_name: String(p.name || pCode).trim(),
            type: String(p.type || "slot").trim(),
            banner,
            portrait,
            landscape
          });
          activeForProvider++;
        }
      }

      if (activeForProvider > 0) {
        providersWithCounts.push({
          id: Number(p.id || 0),
          code: String(p.code).trim(),
          name: String(p.name || p.code).trim(),
          type: String(p.type || "slot").trim(),
          status: 1,
          gameCount: activeForProvider
        });
      }
    }

    const catalog: NexusCatalog = {
      syncedAt: new Date().toISOString(),
      providers: providersWithCounts,
      games: Array.from(dedupGames.values())
    };

    const existingCached = getCachedNexusCatalog(true);
    if (existingCached && existingCached.games.length > 0 && catalog.games.length < Math.floor(existingCached.games.length * 0.5)) {
      throw new Error(`Partial NexusGGR sync (${catalog.games.length} vs ${existingCached.games.length} cached); preserving existing catalog`);
    }

    try {
      const serialized = JSON.stringify(catalog);
      fs.mkdirSync(path.dirname(CATALOG_FILE), { recursive: true });
      fs.writeFileSync(CATALOG_FILE, serialized, "utf8");
      if (fs.existsSync(path.dirname(PUBLIC_CATALOG_FILE))) {
        fs.writeFileSync(PUBLIC_CATALOG_FILE, serialized, "utf8");
      }
    } catch (err) {
      console.warn("[NexusGGR] Failed saving catalog cache:", (err as Error)?.message);
    }

    memoryCatalog = catalog;
    return catalog;
  })();

  try {
    return await syncInProgress;
  } finally {
    syncInProgress = null;
  }
}

export function isSeamlessAgent(): boolean {
  return Date.now() < seamlessModeDetectedUntil;
}

export async function ensureDemoUser(userCode: string): Promise<{ created: boolean; seamless: boolean; initialBalance: number | null; error?: string }> {
  if (isSeamlessAgent()) return { created: false, seamless: true, initialBalance: null };
  if (createdUsersCache.has(userCode)) return { created: true, seamless: false, initialBalance: null };
  const { agentCode, agentToken } = getNexusConfig();
  try {
    const res = await postNexusIPv4({
      method: "user_create",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode
    });
    if (Number(res?.code) === 7770415 || /seamless/i.test(String(res?.msg || ""))) {
      markSeamlessMode();
      return { created: false, seamless: true, initialBalance: null };
    }
    if (res?.status === 1 || Number(res?.code) === 7770002 || /duplicated/i.test(String(res?.msg || ""))) {
      createdUsersCache.add(userCode);
      const rawCreatedBal = res?.user_balance ?? res?.balance;
      const numCreatedBal = rawCreatedBal !== undefined && rawCreatedBal !== null ? Number(rawCreatedBal) : NaN;
      return {
        created: true,
        seamless: false,
        initialBalance: Number.isFinite(numCreatedBal) ? Number(numCreatedBal.toFixed(2)) : null
      };
    }
    return { created: false, seamless: false, initialBalance: null, error: String(res?.msg || res?.code || "") };
  } catch (err) {
    const msg = (err as Error)?.message || "user_create failed";
    console.warn("[NexusGGR] user_create notice:", msg);
    return { created: false, seamless: false, initialBalance: null, error: msg };
  }
}

export async function getNexusUserBalance(userCode: string): Promise<{ mode: "seamless" | "transfer"; balance: number | null; totalDebit: number; totalCredit: number; validUser: boolean; authError?: boolean; error?: string }> {
  const { agentCode, agentToken } = getNexusConfig();
  if (isSeamlessAgent()) {
    return { mode: "seamless", balance: null, totalDebit: 0, totalCredit: 0, validUser: false };
  }
  const fetchMoneyInfo = async () => {
    return await postNexusIPv4({
      method: "money_info",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode
    });
  };

  let info = await fetchMoneyInfo();
  if (Number(info?.code) === 7770415 || /seamless/i.test(String(info?.msg || ""))) {
    markSeamlessMode();
    return { mode: "seamless", balance: null, totalDebit: 0, totalCredit: 0, validUser: false };
  }

  if (Number(info?.code) === 7770404 || /invalid\s*agent|unauthorized/i.test(String(info?.msg || ""))) {
    return {
      mode: "transfer",
      balance: null,
      totalDebit: 0,
      totalCredit: 0,
      validUser: false,
      authError: true,
      error: "NexusGGR API Token বা Agent Code সঠিক নয়—অনুগ্রহ করে ৩২ অক্ষরের সঠিক Token দিন।"
    };
  }

  // If money_info failed due to rate limit even after postNexusIPv4 retry, wait and retry once more
  if (Number(info?.code) === 7770429 || /rate\s*limit/i.test(String(info?.msg || ""))) {
    await sleep(750);
    info = await fetchMoneyInfo();
    if (Number(info?.code) === 7770415 || /seamless/i.test(String(info?.msg || ""))) {
      markSeamlessMode();
      return { mode: "seamless", balance: null, totalDebit: 0, totalCredit: 0, validUser: false };
    }
  }

  let ensureRes: { created: boolean; seamless: boolean; initialBalance: number | null; error?: string } | null = null;
  if (!info?.user || !info.user.user_code) {
    await sleep(320);
    ensureRes = await ensureDemoUser(userCode);
    if (ensureRes.seamless || isSeamlessAgent()) {
      return { mode: "seamless", balance: null, totalDebit: 0, totalCredit: 0, validUser: false };
    }
    // If user_create just created the user with a known initialBalance (e.g. 0), pause briefly before verifying via money_info
    await sleep(450);
    try {
      info = await fetchMoneyInfo();
      if (Number(info?.code) === 7770415 || /seamless/i.test(String(info?.msg || ""))) {
        markSeamlessMode();
        return { mode: "seamless", balance: null, totalDebit: 0, totalCredit: 0, validUser: false };
      }
    } catch (miErr: any) {
      if (ensureRes.created && ensureRes.initialBalance !== null) {
        return {
          mode: "transfer",
          balance: ensureRes.initialBalance,
          totalDebit: 0,
          totalCredit: 0,
          validUser: true
        };
      }
      throw miErr;
    }
  } else {
    createdUsersCache.add(userCode);
  }

  const hasUser = Boolean(info?.status === 1 && info?.user && info.user.user_code);
  const rawBal = info?.user?.balance;
  if (!hasUser || rawBal === undefined || rawBal === null) {
    if (ensureRes?.created && ensureRes.initialBalance !== null) {
      return {
        mode: "transfer",
        balance: ensureRes.initialBalance,
        totalDebit: 0,
        totalCredit: 0,
        validUser: true
      };
    }
    const detail = info?.msg || ensureRes?.error || (info?.code ? `code ${info.code}` : "");
    return {
      mode: "transfer",
      balance: null,
      totalDebit: 0,
      totalCredit: 0,
      validUser: false,
      error: detail ? `NexusGGR wallet error: ${detail}` : "Could not read NexusGGR user wallet"
    };
  }
  const num = Number(rawBal);
  const totalDebit = Number(info?.user?.total_debit ?? 0) || 0;
  const totalCredit = Number(info?.user?.total_credit ?? 0) || 0;
  return {
    mode: "transfer",
    balance: Number.isFinite(num) ? Number(num.toFixed(2)) : null,
    totalDebit,
    totalCredit,
    validUser: Number.isFinite(num)
  };
}

export async function transferSyncToNexus(userCode: string, targetBalance: number): Promise<{ mode: "seamless" | "transfer"; balance: number | null; depositOk: boolean; totalDebit: number; error?: string }> {
  const { agentCode, agentToken } = getNexusConfig();
  let check = await getNexusUserBalance(userCode);
  if (check.mode === "seamless") {
    return { mode: "seamless", balance: null, depositOk: true, totalDebit: 0 };
  }
  if (check.authError) {
    return { mode: "transfer", balance: null, depositOk: false, totalDebit: 0, error: check.error };
  }
  if (!check.validUser || check.balance === null) {
    await sleep(650);
    check = await getNexusUserBalance(userCode);
    if (check.mode === "seamless") {
      return { mode: "seamless", balance: null, depositOk: true, totalDebit: 0 };
    }
  }
  if (!check.validUser || check.balance === null) {
    return { mode: "transfer", balance: null, depositOk: false, totalDebit: 0, error: check.error || "Could not read NexusGGR user wallet" };
  }
  const curBal = check.balance;
  const target = Math.max(0, Number(targetBalance.toFixed(2)));
  const diff = Number((target - curBal).toFixed(2));
  const agentSign = `sn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(/[^A-Za-z0-9_]/g, "_");

  if (diff >= 0.01) {
    const depRes = await postNexusIPv4({
      method: "user_deposit",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode,
      amount: diff,
      agent_sign: agentSign
    });
    if (Number(depRes?.code) === 7770415 || /seamless/i.test(String(depRes?.msg || ""))) {
      markSeamlessMode();
      return { mode: "seamless", balance: null, depositOk: true, totalDebit: 0 };
    }
    if (depRes?.status === 1 && depRes?.user_balance !== undefined) {
      return {
        mode: "transfer",
        balance: Number(Number(depRes.user_balance).toFixed(2)),
        depositOk: true,
        totalDebit: check.totalDebit
      };
    }
    return {
      mode: "transfer",
      balance: curBal,
      depositOk: false,
      totalDebit: check.totalDebit,
      error: depRes?.msg || "user_deposit failed"
    };
  } else if (diff <= -0.01) {
    const wdAmt = Number(Math.abs(diff).toFixed(2));
    const wdRes = await postNexusIPv4({
      method: "user_withdraw",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode,
      amount: wdAmt,
      agent_sign: agentSign
    });
    if (Number(wdRes?.code) === 7770415 || /seamless/i.test(String(wdRes?.msg || ""))) {
      markSeamlessMode();
      return { mode: "seamless", balance: null, depositOk: true, totalDebit: 0 };
    }
    if (wdRes?.status === 1 && wdRes?.user_balance !== undefined) {
      return {
        mode: "transfer",
        balance: Number(Number(wdRes.user_balance).toFixed(2)),
        depositOk: true,
        totalDebit: check.totalDebit
      };
    }
    return {
      mode: "transfer",
      balance: curBal,
      depositOk: false,
      totalDebit: check.totalDebit,
      error: wdRes?.msg || "user_withdraw failed"
    };
  }
  return { mode: "transfer", balance: curBal, depositOk: true, totalDebit: check.totalDebit };
}

export async function transferPullFromNexus(userCode: string, withdrawAll = false): Promise<{ mode: "seamless" | "transfer"; balance: number | null; totalDebit: number; validUser: boolean }> {
  const { agentCode, agentToken } = getNexusConfig();
  const check = await getNexusUserBalance(userCode);
  if (check.mode === "seamless" || !check.validUser || check.balance === null) {
    return { mode: check.mode, balance: null, totalDebit: check.totalDebit, validUser: false };
  }
  const curBal = Number(check.balance.toFixed(2));
  if (withdrawAll && curBal >= 0.01) {
    const agentSign = `snw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(/[^A-Za-z0-9_]/g, "_");
    await postNexusIPv4({
      method: "user_withdraw",
      agent_code: agentCode,
      agent_token: agentToken,
      user_code: userCode,
      amount: curBal,
      agent_sign: agentSign
    }).catch(() => null);
  }
  return { mode: "transfer", balance: curBal, totalDebit: check.totalDebit, validUser: true };
}

export async function launchNexusGame(params: {
  userCode?: string;
  providerCode: string;
  gameCode?: string;
  lang?: string;
  lobbyUrl?: string;
}): Promise<{ success: boolean; launch_url: string; provider_code: string; game_code: string }> {
  const { agentCode, agentToken } = getNexusConfig();
  const providerCode = String(params.providerCode || "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,32}$/.test(providerCode)) {
    throw new Error("Invalid provider_code");
  }

  const catalog = getCachedNexusCatalog();
  if (catalog && catalog.providers.length > 0) {
    const validProv = catalog.providers.some((p) => p.code.toUpperCase() === providerCode);
    if (!validProv) {
      throw new Error("Selected provider is not active in official catalog.");
    }
  }

  const gameCode = String(params.gameCode ?? "").trim();
  if (gameCode && !/^[A-Za-z0-9_.:-]{1,128}$/.test(gameCode)) {
    throw new Error("Invalid game_code");
  }

  const rawUser = String(params.userCode || "demo_player_sn777")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 48);
  const safeUserCode = rawUser.length >= 3 ? rawUser : "demo_player_sn777";

  await ensureDemoUser(safeUserCode);

  const reqPayload: Record<string, any> = {
    method: "game_launch",
    agent_code: agentCode,
    agent_token: agentToken,
    user_code: safeUserCode,
    provider_code: providerCode,
    lang: params.lang === "bn" ? "en" : (params.lang || "en")
  };
  if (gameCode) {
    reqPayload.game_code = gameCode;
  } else {
    reqPayload.game_code = "";
  }
  if (params.lobbyUrl && /^https?:\/\//i.test(params.lobbyUrl)) {
    reqPayload.lobby_url = params.lobbyUrl;
  }

  const launchRes = await postNexusIPv4(reqPayload, 20000);
  if (launchRes?.status !== 1 || !launchRes?.launch_url) {
    throw new Error(launchRes?.msg || "Game launch rejected by provider API");
  }

  const parsedLaunch = new URL(String(launchRes.launch_url));
  if (parsedLaunch.protocol !== "https:" && parsedLaunch.protocol !== "http:") {
    throw new Error("Unsafe launch URL protocol returned by upstream");
  }

  return {
    success: true,
    launch_url: parsedLaunch.toString(),
    provider_code: providerCode,
    game_code: gameCode
  };
}
