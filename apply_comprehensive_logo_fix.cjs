const fs = require("fs");
const path = require("path");

// Read the new download.jpeg file that was downloaded from the user's exact link
const b = fs.readFileSync("public/assets/images/usdt_erc20_logo.jpg");
const erc20B64 = "data:image/jpeg;base64," + b.toString("base64");

const trc20BloggerUrl = "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiHxTVmsPhoRbueBw4UlOC24trYfdbAa8V_zAz6AoOAQD3vhfoxeSapZE0UNEOENAd9dyFA6tyQDPrpBR2P3q45b-pndVzH-kyZSrNUTxhc3nl40A_KpS_vAMNeQZE-R0dCOFydOz-JXDqcKbTNAR8WnCAdWbjXj6XBR3QS1c2tIq_2QWdOc0gqKg_HjgA9/s785/Screenshot_20261130-205654~2.jpg";
const erc20BloggerUrl = "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEjCwKA2RJeeYRTd1ua8octzL1kCkfG--Z26GWXtma0y8hYh72qlN1Q97jY5TrN-xwmnNI-MjPZl1RVDRUhPXMTQBsycDBqF1TZZ-4LA5TI2r89pGRoU3absxaMofPyyjzkoHhTumW-OnmDhQmniX8ATT5tqGRGTv6euLqUcKrIh5Fo9l3ukj30jhXKUq7c0/s196/download.jpeg";

let js = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

// 1. Bi Array: set TRC20 to blogger URL and ERC20 to bulletproof base64 data URI
const oldBiMatch = /\{id:"usdt"[^}]+\},\s*\{id:"usdterc20"[^}]+\}/;
const newBiEntry = `{id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"${trc20BloggerUrl}"},{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"${erc20B64}"}`;

if (oldBiMatch.test(js)) {
  js = js.replace(oldBiMatch, newBiEntry);
  console.log("Updated Bi array with TRC20 and bulletproof base64 ERC20");
} else {
  console.log("oldBiMatch not found, applying replacement on usdterc20 directly");
  js = js.replace(/id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"[^"]+"/, `id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"${erc20B64}"`);
}

// 2. Fix the payment banner onError so Be===usdt uses TRC20 and Be===usdterc20 uses ERC20
const oldBannerOnError = /onError:ev=>\{if\(Be==="usdt"\)[^}]+else if\(Be==="usdterc20"\)[^}]+\}/;
const newBannerOnError = `onError:ev=>{if(Be==="usdt")ev.currentTarget.src="${trc20BloggerUrl}";else if(Be==="usdterc20")ev.currentTarget.src="${erc20BloggerUrl}";else ev.currentTarget.src="/assets/images/usdt_logo.svg"}`;
if (oldBannerOnError.test(js)) {
  js = js.replace(oldBannerOnError, newBannerOnError);
  console.log("Updated payment banner onError handler");
}

// 3. Amount pkg buttons ($15, $20, etc): ensure when Be==="usdterc20", it uses erc20B64
const oldPkgSrc = /Be==="usdterc20"\?"https:\/\/blogger\.googleusercontent\.com\/img\/b\/R29vZ2xl\/[^"]+":"\/assets\/images\/usdt_logo\.svg"/;
if (oldPkgSrc.test(js)) {
  js = js.replace(oldPkgSrc, `Be==="usdterc20"?"${erc20B64}":"/assets/images/usdt_logo.svg"`);
  console.log("Updated pkg button logo to erc20B64");
}

// 4. Update index-sn777-v13-nagad.js across all three directories
["public", "dist", "dist_backup"].forEach(d => {
  const dir = path.join(d, "assets");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index-sn777-v13-nagad.js"), js, "utf8");
});
console.log("Synced index-sn777-v13-nagad.js across public, dist, and dist_backup");

// 5. Update build.cjs so it always syncs public/assets to dist/assets and dist_backup/assets
let buildScript = fs.readFileSync("build.cjs", "utf8");
if (!buildScript.includes("// Sync public/assets to dist/assets")) {
  buildScript = buildScript.replace(
    'if (fs.existsSync("dist_backup")) {\n  copyDir("dist_backup", "dist");\n}',
    `if (fs.existsSync("dist_backup")) {\n  copyDir("dist_backup", "dist");\n}\n// Sync public/assets to dist/assets and dist_backup\nif (fs.existsSync("public/assets")) {\n  copyDir("public/assets", "dist/assets");\n  copyDir("public/assets", "dist_backup/assets");\n}`
  );
  fs.writeFileSync("build.cjs", buildScript, "utf8");
  console.log("Updated build.cjs to always keep dist in sync with public/assets");
}

// 6. Bump cache busting version in index.html and sw.js
const newVer = "1796075000000";
["index.html", "dist/index.html", "dist_backup/index.html"].forEach(p => {
  if (fs.existsSync(p)) {
    let html = fs.readFileSync(p, "utf8");
    html = html.replace(/index-sn777-v13-nagad\.js\?v=\d+/g, `index-sn777-v13-nagad.js?v=${newVer}`);
    fs.writeFileSync(p, html, "utf8");
  }
});

let sw = fs.readFileSync("sw.js", "utf8");
sw = sw.replace(/CACHE_NAME\s*=\s*"[^"]+"/, 'CACHE_NAME = "sn777-v180-responsive"');
sw = sw.replace(/index-sn777-v13-nagad\.js\?v=\d+/g, `index-sn777-v13-nagad.js?v=${newVer}`);
fs.writeFileSync("sw.js", sw, "utf8");
fs.writeFileSync("dist/sw.js", sw, "utf8");
fs.writeFileSync("dist_backup/sw.js", sw, "utf8");

console.log("All updates completed successfully!");
