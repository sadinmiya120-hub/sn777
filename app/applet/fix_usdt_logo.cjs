const fs = require("fs");
let s = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

const oldBi = `{id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiHxTVmsPhoRbueBw4UlOC24trYfdbAa8V_zAz6AoOAQD3vhfoxeSapZE0UNEOENAd9dyFA6tyQDPrpBR2P3q45b-pndVzH-kyZSrNUTxhc3nl40A_KpS_vAMNeQZE-R0dCOFydOz-JXDqcKbTNAR8WnCAdWbjXj6XBR3QS1c2tIq_2QWdOc0gqKg_HjgA9/s785/Screenshot_20261130-205654~2.jpg"},{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgPLoB7N1Juia5vrsodGnitAsB1mzIWmzMkZjO_9OWCLJj8SuOSz8TwDi8tW847iVIvfgoyea3M9pPsJj-Wp8NQMjyyhQ789vofcoZtMOP2DB2hIFddVY1NuUIbx9_D0XsOgaDwzzyB08SUg9vXd0imNCscvOLmpHCZQosrg9IiNCdutbTQU2UHC9nRV3JH/s762/Screenshot_20261130-205923~2.jpg"}`;

const newBi = `{id:"usdt",name:"USDT (TRC20)",color:"#26a17b",logo:"https://assets.coingecko.com/coins/images/325/large/Tether.png"},{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"https://assets.coingecko.com/coins/images/325/large/Tether.png"}`;

if (s.includes(oldBi)) {
  s = s.replace(oldBi, newBi);
  console.log("Replaced USDT/ERC20 logos with reliable Tether logo.");
} else {
  console.warn("Exact oldBi string not found, trying regex or partial replacement.");
  s = s.replace(/\{id:"usdt"[^}]+\},\s*\{id:"usdterc20"[^}]+\}/, newBi);
}

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", s, "utf8");
fs.copyFileSync("public/assets/index-sn777-v13-nagad.js", "dist/assets/index-sn777-v13-nagad.js");
console.log("USDT ERC20 logo fixed successfully!");
