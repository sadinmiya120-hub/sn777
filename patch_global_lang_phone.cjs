const fs = require("fs");
let s = fs.readFileSync("public/assets/index-sn777-v13-nagad.js", "utf8");

function replaceExact(label, from, to) {
  const parts = s.split(from);
  if (parts.length !== 2) throw new Error(`Patch "${label}" expected 1 match, got ${parts.length - 1}`);
  s = parts.join(to);
  console.log("OK:", label);
}

// 1. Relax phone validation in signup handler to accept any international phone number (min 6 digits)
replaceExact(
  "Relax signup phone validation for global numbers",
  `  const _rawPh=(an.phone||"").toString().replace(/\\D/g,"");
  let _stdPh=_rawPh;
  if(_stdPh.length===10&&_stdPh.startsWith("1")){
    _stdPh="0"+_stdPh;
  }
  if(_stdPh.length!==11||!/^01[3-9]\\d{8}$/.test(_stdPh)){
    xe(!1);
    Fe("দয়া করে সঠিক ১১ সংখ্যার মোবাইল নাম্বার দিন (যেমন: 01XXXXXXXXX)");
    Je(!0);
    return;
  }`,
  `  const _rawPh=(an.phone||"").toString().trim();
  if(!_rawPh || _rawPh.replace(/\\D/g,"").length < 6){
    xe(!1);
    Fe("দয়া করে সঠিক ফোন নাম্বার প্রদান করুন");
    Je(!0);
    return;
  }
  let _stdPh = _rawPh;`
);

// 2. Allow any international phone input in signup form (remove maxLength:11 and strict digit restriction)
replaceExact(
  "Allow international phone input in signup form",
  `value:an.phone,onChange:E=>ri(L=>({...L,phone:E.target.value.replace(/\\D/g,"")})),maxLength:11`,
  `value:an.phone,onChange:E=>ri(L=>({...L,phone:E.target.value}))`
);

// 3. Expand sidebar language picker to support comprehensive world languages
const oldLangUi = `snLangOpen&&o.jsxs("div",{style:{margin:"4px 20px",paddingLeft:"52px",display:"flex",gap:"8px"},children:[o.jsx("button",{type:"button",onClick:()=>{setSnLang("bn");on.setItem("sn777_lang","bn");setSnLangOpen(!1);if(window.snApplyDomLang)window.snApplyDomLang("bn")},style:{padding:"4px 12px",borderRadius:"6px",fontSize:"12px",fontWeight:700,cursor:"pointer",border:"1px solid "+(snLang==="bn"?"#3157AD":"#cbd5e1"),backgroundColor:snLang==="bn"?"#3157AD":"#ffffff",color:snLang==="bn"?"#ffffff":"#1F2634"},children:"বাংলা"}),o.jsx("button",{type:"button",onClick:()=>{setSnLang("en");on.setItem("sn777_lang","en");setSnLangOpen(!1);if(window.snApplyDomLang)window.snApplyDomLang("en")},style:{padding:"4px 12px",borderRadius:"6px",fontSize:"12px",fontWeight:700,cursor:"pointer",border:"1px solid "+(snLang==="en"?"#3157AD":"#cbd5e1"),backgroundColor:snLang==="en"?"#3157AD":"#ffffff",color:snLang==="en"?"#ffffff":"#1F2634"},children:"English"})]})`;

const newLangUi = `snLangOpen&&o.jsx("div",{style:{margin:"6px 16px",padding:"8px",backgroundColor:"#f8fafc",borderRadius:"12px",border:"1px solid #e2136e",display:"grid",gridTemplateColumns:"repeat(3, minmax(0, 1fr))",gap:"6px",maxHeight:"190px",overflowY:"auto"},children:[
  {code:"bn",label:"বাংলা"},
  {code:"en",label:"English"},
  {code:"hi",label:"हिन्दी"},
  {code:"es",label:"Español"},
  {code:"fr",label:"Français"},
  {code:"ar",label:"العربية"},
  {code:"zh",label:"中文"},
  {code:"ru",label:"Русский"},
  {code:"pt",label:"Português"},
  {code:"ur",label:"اردو"},
  {code:"de",label:"Deutsch"},
  {code:"ja",label:"日本語"},
  {code:"ko",label:"한국어"},
  {code:"tr",label:"Türkçe"},
  {code:"vi",label:"Tiếng Việt"},
  {code:"th",label:"ภาษาไทย"}
].map(l=>o.jsx("button",{type:"button",onClick:()=>{setSnLang(l.code);on.setItem("sn777_lang",l.code);setSnLangOpen(!1);if(window.snApplyDomLang)window.snApplyDomLang(l.code)},style:{padding:"5px 6px",borderRadius:"6px",fontSize:"11px",fontWeight:700,cursor:"pointer",border:"1px solid "+(snLang===l.code?"#3157AD":"#cbd5e1"),backgroundColor:snLang===l.code?"#3157AD":"#ffffff",color:snLang===l.code?"#ffffff":"#1F2634",textAlign:"center",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"},children:l.label},"lang-"+l.code))})`;

replaceExact("Expand sidebar language picker to world languages", oldLangUi, newLangUi);

fs.writeFileSync("public/assets/index-sn777-v13-nagad.js", s, "utf8");
fs.copyFileSync("public/assets/index-sn777-v13-nagad.js", "dist/assets/index-sn777-v13-nagad.js");
console.log("Global languages & international phone validation applied successfully!");
