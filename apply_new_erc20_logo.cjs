const fs = require("fs");

const newErc20BloggerUrl = "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEjCwKA2RJeeYRTd1ua8octzL1kCkfG--Z26GWXtma0y8hYh72qlN1Q97jY5TrN-xwmnNI-MjPZl1RVDRUhPXMTQBsycDBqF1TZZ-4LA5TI2r89pGRoU3absxaMofPyyjzkoHhTumW-OnmDhQmniX8ATT5tqGRGTv6euLqUcKrIh5Fo9l3ukj30jhXKUq7c0/s196/download.jpeg";

let js = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

// Update any previous fallback blogger URL for usdterc20
js = js.replaceAll(
  "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgPLoB7N1Juia5vrsodGnitAsB1mzIWmzMkZjO_9OWCLJj8SuOSz8TwDi8tW847iVIvfgoyea3M9pPsJj-Wp8NQMjyyhQ789vofcoZtMOP2DB2hIFddVY1NuUIbx9_D0XsOgaDwzzyB08SUg9vXd0imNCscvOLmpHCZQosrg9IiNCdutbTQU2UHC9nRV3JH/s762/Screenshot_20261130-205923~2.jpg",
  newErc20BloggerUrl
);
js = js.replaceAll(
  "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgPLoB7N1Juia5vrsodGnitAsB1mzIWmzMkZjO_9OWCLJj8SuOSz8TwDi8tW847iVIvfgoyea3M9pPsJj-Wp8NQMjyyhQ789vofcoZtMOP2DB2hIFddVy1NuUIbx9_D0XsOgaDwzzyB08SUg9vXd0imNCscvOLmpHCZQosrg9IiNCdutbTQU2UHC9nRV3JH/s762/Screenshot_20261130-205923~2.jpg",
  newErc20BloggerUrl
);

// Ensure Bi array has usdterc20 pointing to local fast path
js = js.replace(
  /id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"[^"]+"/,
  'id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"/assets/images/usdt_erc20_logo.jpg"'
);

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", js, "utf8");
fs.writeFileSync("dist/assets/index-sn777-v13-nagad.js", js, "utf8");
fs.writeFileSync("dist_backup/assets/index-sn777-v13-nagad.js", js, "utf8");

// Bump cache version in sw.js
let sw = fs.readFileSync("sw.js", "utf8");
sw = sw.replace(/CACHE_NAME\s*=\s*"[^"]+"/, 'CACHE_NAME = "sn777-v176-responsive"');
sw = sw.replaceAll("1796065000000", "1796068000000");
fs.writeFileSync("sw.js", sw, "utf8");
fs.writeFileSync("dist/sw.js", sw, "utf8");

// Bump script version in index.html, dist/index.html, dist_backup/index.html
["index.html", "dist/index.html", "dist_backup/index.html"].forEach(p => {
  if (fs.existsSync(p)) {
    let html = fs.readFileSync(p, "utf8");
    html = html.replaceAll("1796065000000", "1796068000000");
    fs.writeFileSync(p, html, "utf8");
    console.log("Updated", p);
  }
});

console.log("Successfully set new USDT ERC20 logo!");
