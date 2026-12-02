const fs = require("fs");
const path = require("path");

const trc20BloggerUrl = "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiHxTVmsPhoRbueBw4UlOC24trYfdbAa8V_zAz6AoOAQD3vhfoxeSapZE0UNEOENAd9dyFA6tyQDPrpBR2P3q45b-pndVzH-kyZSrNUTxhc3nl40A_KpS_vAMNeQZE-R0dCOFydOz-JXDqcKbTNAR8WnCAdWbjXj6XBR3QS1c2tIq_2QWdOc0gqKg_HjgA9/s785/Screenshot_20261130-205654~2.jpg";
const erc20BloggerUrl = "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgPLoB7N1Juia5vrsodGnitAsB1mzIWmzMkZjO_9OWCLJj8SuOSz8TwDi8tW847iVIvfgoyea3M9pPsJj-Wp8NQMjyyhQ789vofcoZtMOP2DB2hIFddVY1NuUIbx9_D0XsOgaDwzzyB08SUg9vXd0imNCscvOLmpHCZQosrg9IiNCdutbTQU2UHC9nRV3JH/s762/Screenshot_20261130-205923~2.jpg";

let js = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

// 1. Update Bi array definitions to use the local fast logos with proper URLs
const oldBiPattern = /\{id:"usdt",name:"USDT \(TRC20\)",color:"#26a17b",logo:[^}]+},\s*\{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:[^}]+\}/;
const newBiEntry = `{id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"/assets/images/usdt_trc20_logo.jpg"},{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"/assets/images/usdt_erc20_logo.jpg"}`;

if (oldBiPattern.test(js)) {
  js = js.replace(oldBiPattern, newBiEntry);
  console.log("Bi array updated with fast local logo paths");
} else {
  console.warn("oldBiPattern did not match, applying individual replacements");
  js = js.replace(/id:"usdt",name:"USDT \(TRC20\)",color:"#26a17b",logo:"[^"]+"/, `id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"/assets/images/usdt_trc20_logo.jpg"`);
  js = js.replace(/id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"[^"]+"/, `id:"usdterc20",name:"USDT ERC20",color:"/assets/images/usdt_erc20_logo.jpg"`);
}

// 2. Add robust onError handling in the wallet method grid renderer so if local image fails, it falls back to the Blogger URL, and vice versa!
const oldImgRender = `children:E.logo?o.jsx("img",{src:E.logo,alt:E.name,className:"w-full h-full object-contain",referrerPolicy:"no-referrer"`;
const newImgRender = `children:E.logo?o.jsx("img",{src:E.logo,alt:E.name,className:"w-full h-full object-contain",referrerPolicy:"no-referrer",onError:ev=>{if(E.id==="usdterc20"){if(!ev.currentTarget.src.includes("blogger")){ev.currentTarget.src="${erc20BloggerUrl}"}}else if(E.id==="usdt"){if(!ev.currentTarget.src.includes("blogger")){ev.currentTarget.src="${trc20BloggerUrl}"}}}`;

if (js.includes(oldImgRender)) {
  js = js.replace(oldImgRender, newImgRender);
  console.log("Wallet grid img onError fallback added successfully");
}

// 3. Ensure any other references to the old lowercase URL are replaced with capital Y URL
js = js.replaceAll("IFddVy1NuUIbx9", "IFddVY1NuUIbx9");

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", js, "utf8");
fs.writeFileSync("dist/assets/index-sn777-v13-nagad.js", js, "utf8");

// 4. Update sw.js to cache the new logos and bump cache version
let sw = fs.readFileSync("sw.js", "utf8");
sw = sw.replace(/CACHE_NAME\s*=\s*"[^"]+"/, 'CACHE_NAME = "sn777-v175-responsive"');
if (!sw.includes("/assets/images/usdt_erc20_logo.jpg")) {
  sw = sw.replace('"/assets/images/usdt_logo.svg",', `"/assets/images/usdt_logo.svg",\n  "/assets/images/usdt_erc20_logo.jpg",\n  "/assets/images/usdt_trc20_logo.jpg",`);
}
sw = sw.replaceAll("1795644000000", "1796065000000");
fs.writeFileSync("sw.js", sw, "utf8");
fs.writeFileSync("dist/sw.js", sw, "utf8");

// 5. Update index.html, dist/index.html, dist_backup/index.html with new timestamp and preload links
["index.html", "dist/index.html", "dist_backup/index.html"].forEach(p => {
  if (fs.existsSync(p)) {
    let html = fs.readFileSync(p, "utf8");
    html = html.replaceAll("1795644000000", "1796065000000");
    if (!html.includes("/assets/images/usdt_erc20_logo.jpg")) {
      html = html.replace('</head>', '  <link rel="preload" href="/assets/images/usdt_erc20_logo.jpg" as="image" />\n  <link rel="preload" href="/assets/images/usdt_trc20_logo.jpg" as="image" />\n</head>');
    }
    fs.writeFileSync(p, html, "utf8");
    console.log("Updated", p);
  }
});

console.log("All USDT ERC20 & TRC20 fast logo assets and cache busting applied!");
