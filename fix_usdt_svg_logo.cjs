const fs = require("fs");
let s = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

const usdtSvgLogo = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><circle cx='16' cy='16' r='16' fill='%2326a17b'/><path d='M17.5 14.5v-3.5h4V8H10.5v3h4v3.5c-3.5.2-6 1.5-6 3.1 0 1.8 3.2 3.3 7.2 3.3s7.2-1.5 7.2-3.3c0-1.6-2.5-2.9-6-3.1zm0 4.5c-2.7 0-5-.8-5-1.8s2.3-1.8 5-1.8 5 .8 5 1.8-2.3 1.8-5 1.8z' fill='%23fff'/></svg>";

const oldBiRegex = /\{id:"usdt"[^}]+\},\s*\{id:"usdterc20"[^}]+\}/;
const newBi = `{id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"${usdtSvgLogo}"},{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"${usdtSvgLogo}"}`;

if (oldBiRegex.test(s)) {
  s = s.replace(oldBiRegex, newBi);
  console.log("Replaced USDT/ERC20 logos with bulletproof SVG data URI.");
} else {
  console.warn("Regex did not match Bi array, trying manual replacement.");
  s = s.replace(/id:"usdt"[^}]+logo:"[^"]+"/, `id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"${usdtSvgLogo}"`);
  s = s.replace(/id:"usdterc20"[^}]+logo:"[^"]+"/, `id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"${usdtSvgLogo}"`);
}

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", s, "utf8");
fs.copyFileSync("public/assets/index-sn777-v13-nagad.js", "dist/assets/index-sn777-v13-nagad.js");
console.log("USDT SVG logos applied successfully!");
