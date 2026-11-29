const fs = require("fs");

// 1. Patch public/assets/index-sn777-v13-nagad.js
let js = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

const targetSnippet = `const isIphone=E.amount==="10000",isBike=E.amount==="15000",isBicycle=E.amount==="5000",isDep550=E.amount==="550";`;
const replacementSnippet = `const isIphone=E.amount==="10000",isBike=E.amount==="15000",isBicycle=E.amount==="5000",isDep550=E.amount==="550",isTaka1000=E.amount==="1000";`;

if (!js.includes(targetSnippet)) {
  console.error("Target snippet not found in JS!");
  process.exit(1);
}
js = js.replace(targetSnippet, replacementSnippet);

// Replace condition and img logic
const oldRender = `isIphone||isBike||isBicycle||isDep550?o.jsxs("div",{className:"sn-dep-amt-iphone-row",children:[o.jsx("img",{src:isIphone?"/assets/images/iphone_vip_card_1795942583411.jpg":isBike?"/assets/images/sportbike_vip_card_1795943067748.jpg":isBicycle?"/assets/images/bicycle_vip_card_1795943285934.jpg":"/assets/images/500_taka_wooden_1795943856285.jpg",alt:isIphone?"iPhone Pro Max":isBike?"Sport Bike":isBicycle?"Sport Bicycle":"500 Taka Note",referrerPolicy:"no-referrer",className:isIphone?"sn-dep-amt-iphone-img":isBike?"sn-dep-amt-bike-img":isBicycle?"sn-dep-amt-bicycle-img":"sn-dep-amt-dep550-img",onError:ev=>{ev.currentTarget.style.display="none"}}),o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]})]}):o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]}),E.bonusPercent&&o.jsxs(o.Fragment,{children:[o.jsxs("span",{className:"sn-dep-amt-bonus",children:[E.bonusPercent," বোনাস"]}),o.jsxs("span",{className:"sn-dep-amt-total",children:isIphone?"পাইবেন আইফোন":isBike?"পাইবেন বাইক":isBicycle?"পাইবেন বাইসাইকেল":isDep550?"পাবেন ৳১,১০০":["pাবেন ৳",E.total]})]})`;

const newRender = `isIphone||isBike||isBicycle||isDep550||isTaka1000?o.jsxs("div",{className:"sn-dep-amt-iphone-row",children:[o.jsx("img",{src:isIphone?"/assets/images/iphone_vip_card_1795942583411.jpg":isBike?"/assets/images/sportbike_vip_card_1795943067748.jpg":isBicycle?"/assets/images/bicycle_vip_card_1795943285934.jpg":isTaka1000?"/assets/images/1000_taka_wooden_1795944761053.jpg":"/assets/images/500_taka_wooden_1795943856285.jpg",alt:isIphone?"iPhone Pro Max":isBike?"Sport Bike":isBicycle?"Sport Bicycle":isTaka1000?"1000 Taka Note":"500 Taka Note",referrerPolicy:"no-referrer",className:isIphone?"sn-dep-amt-iphone-img":isBike?"sn-dep-amt-bike-img":isBicycle?"sn-dep-amt-bicycle-img":isTaka1000?"sn-dep-amt-taka1000-img":"sn-dep-amt-dep550-img",onError:ev=>{ev.currentTarget.style.display="none"}}),o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]})]}):o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]}),E.bonusPercent&&o.jsxs(o.Fragment,{children:[o.jsxs("span",{className:"sn-dep-amt-bonus",children:[E.bonusPercent," বোনাস"]}),o.jsxs("span",{className:"sn-dep-amt-total",children:isIphone?"পাইবেন আইফোন":isBike?"পাইবেন বাইক":isBicycle?"পাইবেন বাইসাইকেল":isDep550?"পাবেন ৳১,১০০":isTaka1000?"পাবেন ৳২,০০০":["পাবেন ৳",E.total]})]})`;

if (!js.includes("isIphone||isBike||isBicycle||isDep550?")) {
  console.error("Old render snippet not found in JS!");
  process.exit(1);
}
js = js.replace(oldRender, newRender);

// Update className in button
const oldBtnClass = `className:\`sn-dep-amt-btn \${isIphone?"sn-dep-amt-btn--iphone":isBike?"sn-dep-amt-btn--bike":isBicycle?"sn-dep-amt-btn--bicycle":isDep550?"sn-dep-amt-btn--dep550":""} \${L?"sn-dep-amt-btn--active":""}\``;
const newBtnClass = `className:\`sn-dep-amt-btn \${isIphone?"sn-dep-amt-btn--iphone":isBike?"sn-dep-amt-btn--bike":isBicycle?"sn-dep-amt-btn--bicycle":isDep550?"sn-dep-amt-btn--dep550":isTaka1000?"sn-dep-amt-btn--taka1000":""} \${L?"sn-dep-amt-btn--active":""}\``;

if (!js.includes(oldBtnClass)) {
  console.error("Old btn class not found in JS!");
  process.exit(1);
}
js = js.replace(oldBtnClass, newBtnClass);

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", js, "utf8");
console.log("Successfully patched JS!");

// 2. Patch index.html CSS
let html = fs.readFileSync("index.html", "utf8");
const cssTarget = `.sn-dep-amt-btn--dep550.sn-dep-amt-btn--active {
  border: 2px solid #00559b !important;
  background: linear-gradient(155deg, #eff6ff 0%, #fef9c3 55%, #fde047 100%) !important;
  box-shadow: 0 6px 16px -4px rgba(0, 85, 155, 0.35), 0 0 0 2px rgba(217, 119, 6, 0.3) !important;
}`;

const cssAddition = `
.sn-dep-amt-btn--taka1000 {
  border: 1.5px solid #2563eb !important;
  background: linear-gradient(155deg, #eff6ff 0%, #ffffff 55%, #dbeafe 100%) !important;
  box-shadow: 0 4px 14px -5px rgba(37, 99, 235, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.9) !important;
}
.sn-dep-amt-btn--taka1000.sn-dep-amt-btn--active {
  border: 2px solid #00559b !important;
  background: linear-gradient(155deg, #eff6ff 0%, #dbeafe 55%, #bfdbfe 100%) !important;
  box-shadow: 0 6px 16px -4px rgba(0, 85, 155, 0.35), 0 0 0 2px rgba(37, 99, 235, 0.3) !important;
}
.sn-dep-amt-taka1000-img {
  width: 34px !important;
  height: 22px !important;
  object-fit: contain !important;
  mix-blend-mode: multiply !important;
  flex-shrink: 0 !important;
  display: block !important;
}
.sn-dep-amt-btn--taka1000 .sn-dep-amt-val {
  font-size: 10.2px !important;
  color: #1e3a8a !important;
}
.sn-dep-amt-btn--taka1000 .sn-dep-amt-total {
  color: #1d4ed8 !important;
  font-weight: 800 !important;
}`;

if (html.includes(".sn-dep-amt-btn--taka1000")) {
  console.log("CSS already patched in index.html");
} else if (html.includes(cssTarget)) {
  html = html.replace(cssTarget, cssTarget + cssAddition);
  fs.writeFileSync("index.html", html, "utf8");
  console.log("Successfully patched index.html CSS!");
} else {
  console.error("CSS target not found in index.html");
}
