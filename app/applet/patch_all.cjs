const fs = require('fs');
let code = fs.readFileSync('public/assets/index-sn777-v13-nagad.js', 'utf8');

const oldBankHeader = `var BankAccountSection = function(props) {
  var user = props.user || {};
  var currentMethod = props.currentMethod || "bkash";
  var onSelectMethod = props.onSelectMethod;
  var initialHolder = user.username || user.name || "User";
  var userKey = ((user && (user.id || user.uid || user.username || user.phone)) || "").trim() || "default";
  var availableMethods = [
    { id: "bkash", name: "বিকাশ", sub: "bKash Personal", color: "#e2136e", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEi4UEkhLBUdrPpR2LIahMVOX-QLJ1WG4J1qhr1UUXqDsJYu30zIBFnIuzxDCs5GXkxhvfbjYiiWUNi8hxAFjGCVyntU1_eJ0aGlAjBCPy_0sUgYbyViV9dinzv32zD9fJrdTHUv-sWXy-3AVQwxByAJYVKepxzGIOs6eri4O_UgKPUxSa5Gqkm_t4AbMuny/s554/images%20(18).jpeg" },
    { id: "nagad", name: "নগদ", sub: "Nagad Personal", color: "#f7941d", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEi-QTVs9eBas6GpK2ydqhcGMQylNU_pN-s36BYRmohiHGhQ1WatvM-iqpa1sjGrZIMl2qw0UNhtBFMeNATQy3PJW5z8Eet99916DdaTFQ7fXTGyfEthPITh57pDMhcU4aPXAVvXwMNCmF_h5xSOBP_tRoUzfED_jRU-tzOU0vJx19y_FYAe6C-7Z_7ajilj/s447/images%20(1).png" },
    { id: "rocket", name: "রকেট", sub: "Rocket Personal", color: "#8c3494", logo: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%238c3494'/%3E%3Cpath d='M50 14L24 38l-10-4L50 14z' fill='%23ffffff'/%3E%3Cpath d='M50 14L38 50l-14-12L50 14z' fill='%23e9d5ff'/%3E%3Cpath d='M24 38l4 10 6-6-10-4z' fill='%23c084fc'/%3E%3C/svg%3E" }
  ];`;

const newBankHeader = `var BankAccountSection = function(props) {
  var user = props.user || {};
  var currentMethod = props.currentMethod || "bkash";
  var onSelectMethod = props.onSelectMethod;
  var curCode = props.currency || (typeof window !== "undefined" && window.snGetActiveCurrency ? window.snGetActiveCurrency().code : "BDT");
  var isBdtAcc = curCode === "BDT";
  var initialHolder = user.username || user.name || "User";
  var userKey = ((user && (user.id || user.uid || user.username || user.phone)) || "").trim() || "default";
  var availableMethods = isBdtAcc ? [
    { id: "bkash", name: snT("বিকাশ"), sub: "bKash Personal", color: "#e2136e", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEi4UEkhLBUdrPpR2LIahMVOX-QLJ1WG4J1qhr1UUXqDsJYu30zIBFnIuzxDCs5GXkxhvfbjYiiWUNi8hxAFjGCVyntU1_eJ0aGlAjGCVyntU1_eJ0aGlAjBCPy_0sUgYbyViV9dinzv32zD9fJrdTHUv-sWXy-3AVQwxByAJYVKepxzGIOs6eri4O_UgKPUxSa5Gqkm_t4AbMuny/s554/images%20(18).jpeg" },
    { id: "nagad", name: snT("নগদ"), sub: "Nagad Personal", color: "#f7941d", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEi-QTVs9eBas6GpK2ydqhcGMQylNU_pN-s36BYRmohiHGhQ1WatvM-iqpa1sjGrZIMl2qw0UNhtBFMeNATQy3PJW5z8Eet99916DdaTFQ7fXTGyfEthPITh57pDMhcU4aPXAVvXwMNCmF_h5xSOBP_tRoUzfED_jRU-tzOU0vJx19y_FYAe6C-7Z_7ajilj/s447/images%20(1).png" },
    { id: "rocket", name: snT("রকেট"), sub: "Rocket Personal", color: "#8c3494", logo: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%238c3494'/%3E%3Cpath d='M50 14L24 38l-10-4L50 14z' fill='%23ffffff'/%3E%3Cpath d='M50 14L38 50l-14-12L50 14z' fill='%23e9d5ff'/%3E%3Cpath d='M24 38l4 10 6-6-10-4z' fill='%23c084fc'/%3E%3C/svg%3E" }
  ] : [
    { id: "usdt", name: "USDT (TRC20)", sub: "TRC20 Network", color: "#26a17b", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiHxTVmsPhoRbueBw4UlOC24trYfdbAa8V_zAz6AoOAQD3vhfoxeSapZE0UNEOENAd9dyFA6tyQDPrpBR2P3q45b-pndVzH-kyZSrNUTxhc3nl40A_KpS_vAMNeQZE-R0dCOFydOz-JXDqcKbTNAR8WnCAdWbjXj6XBR3QS1c2tIq_2QWdOc0gqKg_HjgA9/s785/Screenshot_20261130-205654~2.jpg" },
    { id: "usdterc20", name: "USDT (ERC20)", sub: "ERC20 Network", color: "#26a17b", logo: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4QCmRXhpZgAASUkqAAgAAAAEABIBAwABAAAAAQAAADEBAgAHAAAAPgAAABICAwACAAAAAgACAGmHBAABAAAARgAAAAAAAABQaWNhc2EAAAQAAJAHAAQAAAAwMjIwAqAEAAEAAADEAAAAA6AEAAEAAADEAAAAIKQCACEAAAB8AAAAAAAAADBhM2NlOWQxNjdjNDkwYWYwMDAwMDAwMDAwMDAwMDAwAAD/2wCEAAMCAgYICAcICAYICAgIBQUHBQUFBQUHCAYFBwcHBgcFBQUIBgYFBQYGBQUGBgoHBQcICQkJBgULDQoIDQYICQgBAwQEBgUGBgUFCBAGBgYQDQgICAgLCAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICP/AABEIAMQAxAMBEQACEQEDEQH/xAAdAAEAAAcBAQAAAAAAAAAAAAAAAQMEBQYHCAkC/8QASxAAAQMBAwYICgUJCQEAAAAAAAIDBAUBBxIGCBETI0MUISIxM1NUdAkVJDRBQkRzhLMyY2RxtFJVYoGCg6PE1CVRYWWRk5Sy0Rb/xAAYAQEBAQEBAAAAAAAAAAAAAAAAAwECBP/EABcRAQEBAQAAAAAAAAAAAAAAAAABETH/2gAMAwEAAhEDEQA/APVMAAAAAAENAEpbgNUUisJsKYnqjcrOk1iU5Pct4sQFO7i9ID7gJnCnLAJjdTXZ6SQrWqx/eBWtyk28wV1U6AIgAAAAAAAAAAAAAlOO6ALTJrP5IefaonHVKNNfBR2AAAAAAJgYIfcHGqhuqOWA2rtGnpVxesHoVwAAAAAAAAAAAoZM9KQmssmUpQY+CoAAAAABxjnQZ0b9NqEB6KvHGgVPBUEI0YJdmq1E2z9WkDrfJbKhibGYlxnEux5LDL0d/rGQLuAAAAIcr0EhcYVU9FoF1adTbzBVOAAAAAAAAoZk7QBYXXdISRNAoAAAAA1hf1eX4viKsaV5Q/rmY/1fXyAPNzOL8xZt+3sr/ggbo8G/nD6tSqDKVxK1z1Ecc3b2+jgehGq4tPqgfQAAAJgYKunTtFoVK1tsSB9gAAAABSTZOFJ3E6x513SdMRAAAAAABSzZ7bTbjzikpQ23jccJquFbzcvHKhLeftVydZgjt9WyYNBZw/mLff2fkgaBolUdYeZfZcU26y4y9Hcb3bxo9m82++5qvUtmYlSUvJ2NTYb3c0ok2oAAAAAAkKunTlWW8YayAKAAABJdd0WAWGbKxKKpJAAAAAAAAHN+dFeWqyzxeypOL6c/V/wY5JVzf/2A1dnD+Yt9/Z+SBzmB0HmV5wSqFVW0POK4BNc4NPR1fUVAqk9dG3U22JtsViSro3AJwAAAAEwMF4pM7TZotCq5gAIWAWWrSuPQHnvVvKuwAAAAAAGL3kZbt0+G5IV9NPIiN9ZNA4Qq1UdeccdcViW45jkOElVMBq7OH8xb7+z8kDnTg==" }
  ];`;

if (code.includes('var availableMethods = [')) {
  code = code.replace(oldBankHeader, newBankHeader);
}

code = code.replace(
  'var bTypeArr = R.useState(currentMethod && ["bkash","nagad","rocket"].includes(currentMethod.toLowerCase()) ? currentMethod.toLowerCase() : "bkash");',
  'var bTypeArr = R.useState(currentMethod && (isBdtAcc ? ["bkash","nagad","rocket"].includes(currentMethod.toLowerCase()) : ["usdt","usdterc20"].includes(currentMethod.toLowerCase())) ? currentMethod.toLowerCase() : (isBdtAcc ? "bkash" : "usdt"));'
);

const oldHandleSave = `  var handleSave = function() {
    var num = accNumber.replace(/[^0-9]/g, "").trim();
    var isRkt = bankType === "rocket";
    var isValidNum = isRkt ? /^01[3-9]\d{8,9}$/.test(num) : /^01[3-9]\d{8}$/.test(num);
    if (!isValidNum) {
      setFormError(isRkt ? "অনুগ্রহ করে সঠিক ১১ বা ১২ ডিজিটের রকেট নম্বর দিন (যেমন: 017XXXXXXXX)" : "অনুগ্রহ করে সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)");
      return;
    }`;

const newHandleSave = `  var handleSave = function() {
    var num = accNumber.trim();
    if (isBdtAcc) {
      var digits = num.replace(/[^0-9]/g, "");
      var isRkt = bankType === "rocket";
      var isValidNum = isRkt ? /^01[3-9]\d{8,9}$/.test(digits) : /^01[3-9]\d{8}$/.test(digits);
      if (!isValidNum) {
        setFormError(isRkt ? "অনুগ্রহ করে সঠিক ১১ বা ১২ ডিজিটের রকেট নম্বর দিন (যেমন: 017XXXXXXXX)" : "অনুগ্রহ করে সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)");
        return;
      }
      num = digits;
    } else {
      var isTrc = bankType === "usdt";
      var isValidAddr = isTrc ? /^T[1-9A-Za-z]{25,}$/.test(num) : /^0x[a-fA-F0-9]{20,}$/.test(num);
      if (!isValidAddr || num.length < 15) {
        setFormError(isTrc ? "অনুগ্রহ করে সঠিক TRC20 ওয়ালেট এড্রেস দিন (যেমন: T...)" : "অনুগ্রহ করে সঠিক ERC20 ওয়ালেট এড্রেস দিন (যেমন: 0x...)");
        return;
      }
    }`;

if (code.includes(oldHandleSave)) {
  code = code.replace(oldHandleSave, newHandleSave);
}

// Also pass currency: activeCurrency to BankAccountSection where rendered (line ~8500+)
code = code.replace(
  'o.jsx(BankAccountSection, {user:ve||{},currentMethod:Be,onSelectMethod:Ac})',
  'o.jsx(BankAccountSection, {user:ve||{},currentMethod:Be,onSelectMethod:Ac,currency:activeCurrency})'
);

// Also handle deposit section currency constraints:
// When activeCurrency !== "BDT": hide 02 · Gateway Pay, show 1 method active, filter wallet methods to usdt/usdterc20 only, and ensure useEffect forces autopay and usdt.
const oldDepositMethodRender = `o.jsx("h2",{className:"text-slate-800 font-extrabold text-xs md:text-sm",children:"পেমেন্ট পদ্ধতি নির্বাচন করুন"}),o.jsx("span",{style:{fontSize:"10.5px",fontWeight:700,color:"#64748b"},children:"২টি মাধ্যম সক্রিয়"})]}),o.jsxs("div",{className:"sn-method-card-grid",children:[o.jsxs("button",{type:"button","aria-pressed":depCh==="autopay"||depCh==="normal",onClick:()=>setDepCh("autopay"),className:\`sn-method-card sn-method-card--auto \${depCh==="autopay"||depCh==="normal"?"sn-method-card--active":""}\`,children:[o.jsxs("div",{className:"sn-method-left",children:[o.jsx("img",{src:"/assets/images/auto_pay_icon.jpg",alt:"Auto Pay",className:"sn-method-logo-img",referrerPolicy:"no-referrer"}),o.jsxs("div",{className:"sn-method-body",children:[o.jsx("div",{className:"sn-method-kicker",children:"01 · Auto Pay"}),o.jsx("div",{className:"sn-method-title-row",children:o.jsx("span",{className:"sn-method-title",children:"অটো পে"})}),o.jsx("div",{className:"sn-method-meta",children:o.jsx("span",{className:"sn-method-meta-accent",children:"অটো ভেরিফাই"})})]})]}),o.jsx("div",{className:"sn-method-radio",children:(depCh==="autopay"||depCh==="normal")&&o.jsx(Oa,{size:11,strokeWidth:3.5})})]}),o.jsxs("button",{type:"button","aria-pressed":depCh==="gopay",onClick:()=>{setDepCh("gopay");if(Be==="usdt"||Be==="usdterc20"){Ac("bkash");setUsdInput("");fi("")}},className:\`sn-method-card sn-method-card--gopay \${depCh==="gopay"?"sn-method-card--active":""}\`,children:[o.jsxs("div",{className:"sn-method-left",children:[o.jsx("img",{src:"/assets/images/gateway_pay_icon.jpg",alt:"Gateway Pay",className:"sn-method-logo-img",referrerPolicy:"no-referrer"}),o.jsxs("div",{className:"sn-method-body",children:[o.jsx("div",{className:"sn-method-kicker sn-method-kicker--em",children:"02 · Gateway Pay"}),o.jsx("div",{className:"sn-method-title-row",children:o.jsx("span",{className:"sn-method-title",children:"গেটওয়ে পে"})}),o.jsx("div",{className:"sn-method-meta",children:o.jsx("span",{className:"sn-method-meta-em",children:"ইনস্ট্যান্ট"})})]})]}),o.jsx("div",{className:"sn-method-radio",children:depCh==="gopay"&&o.jsx(Oa,{size:11,strokeWidth:3.5})})]})]})]}),`;

const newDepositMethodRender = `o.jsx("h2",{className:"text-slate-800 font-extrabold text-xs md:text-sm",children:snT("পেমেন্ট পদ্ধতি নির্বাচন করুন")}),o.jsx("span",{style:{fontSize:"10.5px",fontWeight:700,color:"#64748b"},children:activeCurrency==="BDT"?snT("২টি মাধ্যম সক্রিয়"):snT("১টি মাধ্যম সক্রিয়")})],}),o.jsx("div",{className:"sn-method-card-grid",style:activeCurrency!=="BDT"?{gridTemplateColumns:"1fr"}:undefined,children:[o.jsxs("button",{type:"button","aria-pressed":depCh==="autopay"||depCh==="normal",onClick:()=>setDepCh("autopay"),className:\`sn-method-card sn-method-card--auto \${depCh==="autopay"||depCh==="normal"?"sn-method-card--active":""}\`,children:[o.jsxs("div",{className:"sn-method-left",children:[o.jsx("img",{src:"/assets/images/auto_pay_icon.jpg",alt:"Auto Pay",className:"sn-method-logo-img",referrerPolicy:"no-referrer"}),o.jsxs("div",{className:"sn-method-body",children:[o.jsx("div",{className:"sn-method-kicker",children:snT("01 · Auto Pay")}),o.jsx("div",{className:"sn-method-title-row",children:o.jsx("span",{className:"sn-method-title",children:snT("অটো পে")})}),o.jsx("div",{className:"sn-method-meta",children:o.jsx("span",{className:"sn-method-meta-accent",children:snT("অটো ভেরিফাই")})})]})]}),o.jsx("div",{className:"sn-method-radio",children:(depCh==="autopay"||depCh==="normal")&&o.jsx(Oa,{size:11,strokeWidth:3.5})})]}),activeCurrency==="BDT"&&o.jsxs("button",{type:"button","aria-pressed":depCh==="gopay",onClick:()=>{setDepCh("gopay");if(Be==="usdt"||Be==="usdterc20"){Ac("bkash");setUsdInput("");fi("")}},className:\`sn-method-card sn-method-card--gopay \${depCh==="gopay"?"sn-method-card--active":""}\`,children:[o.jsxs("div",{className:"sn-method-left",children:[o.jsx("img",{src:"/assets/images/gateway_pay_icon.jpg",alt:"Gateway Pay",className:"sn-method-logo-img",referrerPolicy:"no-referrer"}),o.jsxs("div",{className:"sn-method-body",children:[o.jsx("div",{className:"sn-method-kicker sn-method-kicker--em",children:snT("02 · Gateway Pay")}),o.jsx("div",{className:"sn-method-title-row",children:o.jsx("span",{className:"sn-method-title",children:snT("গেটওয়ে পে")})}),o.jsx("div",{className:"sn-method-meta",children:o.jsx("span",{className:"sn-method-meta-em",children:snT("ইনস্ট্যান্ট")})})]})]}),o.jsx("div",{className:"sn-method-radio",children:depCh==="gopay"&&o.jsx(Oa,{size:11,strokeWidth:3.5})})]})]})]}),`;

if (code.includes(oldDepositMethodRender)) {
  code = code.replace(oldDepositMethodRender, newDepositMethodRender);
  console.log("Replaced deposit method render successfully");
}

// Also update wallet filtering in deposit:
const oldWalletFilter = 'Bi.filter(E=>(depCh==="autopay"||depCh==="normal")?(E.id==="nagad"||E.id==="bkash"||E.id==="usdt"||E.id==="usdterc20"):(E.id==="nagad"||E.id==="bkash"))';
const newWalletFilter = 'Bi.filter(E=>activeCurrency!=="BDT"?(E.id==="usdt"||E.id==="usdterc20"):((depCh==="autopay"||depCh==="normal")?(E.id==="nagad"||E.id==="bkash"||E.id==="usdt"||E.id==="usdterc20"):(E.id==="nagad"||E.id==="bkash")))';

if (code.includes(oldWalletFilter)) {
  code = code.replace(oldWalletFilter, newWalletFilter);
  console.log("Replaced wallet filter successfully");
}

// Also add useEffect to auto force autopay & usdt when activeCurrency !== BDT:
const autoCheckEffect = `R.useEffect(()=>{if(activeCurrency!=="BDT"){if(depCh==="gopay")setDepCh("autopay");if(Be!=="usdt"&&Be!=="usdterc20"){Ac("usdt");}}},[activeCurrency,depCh,Be]);`;
// Insert right after state hooks near line 7670
code = code.replace(
  'const[usdInput,setUsdInput]=R.useState("")',
  'const[usdInput,setUsdInput]=R.useState("");\n  R.useEffect(()=>{if(activeCurrency!=="BDT"){if(depCh==="gopay")setDepCh("autopay");if(Be!=="usdt"&&Be!=="usdterc20"){Ac("usdt");}}},[activeCurrency,depCh,Be]);'
);

fs.writeFileSync('public/assets/index-sn777-v13-nagad.js', code, 'utf8');
console.log("All deposit and bank account currency rules applied successfully.");
