const fs = require("fs");
let s = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

const bloggerUrl = "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgPLoB7N1Juia5vrsodGnitAsB1mzIWmzMkZjO_9OWCLJj8SuOSz8TwDi8tW847iVIvfgoyea3M9pPsJj-Wp8NQMjyyhQ789vofcoZtMOP2DB2hIFddVY1NuUIbx9_D0XsOgaDwzzyB08SUg9vXd0imNCscvOLmpHCZQosrg9IiNCdutbTQU2UHC9nRV3JH/s762/Screenshot_20261130-205923~2.jpg";

s = s.replace(/\{id:"usdterc20"[^}]+\}/, `{id:"usdterc20",name:"USDT ERC20",color:"#26a17b",logo:"${bloggerUrl}"}`);

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", s, "utf8");
if (!fs.existsSync("dist/assets")) {
  fs.mkdirSync("dist/assets", { recursive: true });
}
fs.copyFileSync("public/assets/index-sn777-v13-nagad.js", "dist/assets/index-sn777-v13-nagad.js");
console.log("USDT ERC20 Blogger logo applied successfully!");
