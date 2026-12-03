const fs = require("fs");

const oldAuthContainer = `K==="signup"&&!xs&&o.jsxs(ce.div,{initial:{opacity:0,y:30},animate:{opacity:1,y:0},exit:{opacity:0,y:30},className:"bg-white pb-6",children:[o.jsxs("header",{className:"bg-[#00559b]`;
const newAuthContainer = `K==="signup"&&!xs&&o.jsxs(ce.div,{initial:{opacity:0,y:30},animate:{opacity:1,y:0},exit:{opacity:0,y:30},className:"bg-white pb-6 sn-auth-page",children:[o.jsxs("header",{className:"bg-[#00559b]`;

function patchFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  let s = fs.readFileSync(filePath, "utf8");
  if (s.includes(oldAuthContainer)) {
    s = s.replace(oldAuthContainer, newAuthContainer);
    fs.writeFileSync(filePath, s, "utf8");
    console.log(`[patch_hide_dock_on_auth] Updated ${filePath}`);
  }
}

[
  "public/assets/index-sn777-v13-nagad.js",
  "dist/assets/index-sn777-v13-nagad.js",
  "dist_backup/assets/index-sn777-v13-nagad.js"
].forEach(patchFile);
