const fs = require("fs");

function patchFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  let s = fs.readFileSync(filePath, "utf8");
  let modified = false;

  // 1. Fix malformed useState if present
  const bad1 = `[activeCurrency,setActiveCurrency]=R.useState(();R.useEffect(()=>{var c=(window.snGetActiveCurrency?window.snGetActiveCurrency().code:null)||localStorage.getItem("sn777_currency")||"BDT";if(c&&c!==activeCurrency)setActiveCurrency(c);var t=setInterval(()=>{var cur=(window.snGetActiveCurrency?window.snGetActiveCurrency().code:null)||localStorage.getItem("sn777_currency")||"BDT";if(cur&&cur!==activeCurrency)setActiveCurrency(cur);},300);return()=>clearInterval(t);},[activeCurrency])=>{try{return (typeof window!=="undefined"&&window.snGetActiveCurrency?window.snGetActiveCurrency().code:null)||on.getItem("sn777_currency")||"BDT"}catch(e){return "BDT"}}),`;
  const good1 = `[activeCurrency,setActiveCurrency]=R.useState(()=>{try{return (typeof window!=="undefined"&&window.snGetActiveCurrency?window.snGetActiveCurrency().code:null)||on.getItem("sn777_currency")||"BDT"}catch(e){return "BDT"}}),`;

  if (s.includes(bad1)) {
    s = s.replace(bad1, good1);
    modified = true;
  }

  // 2. Add translations to _snDict if not already present
  if (s.includes("_snDict={en:{") && !s.includes('"01 · Auto Pay"')) {
    s = s.replace(
      "_snDict={",
      '_snDict={en:{"01 · Auto Pay":"01 · Auto Pay","অটো পে":"Auto Pay","অটো ভেরিফাই":"Auto Verify","১টি মাধ্যম সক্রিয়":"1 Method Active"},hi:{"01 · Auto Pay":"01 · ऑटो पे","অটো পে":"ऑटो पे","অটো ভেরিফাই":"ऑटो वेरीफाई","১টি মাধ্যম সক্রিয়":"1 माध्यम सक्रिय"},'
    );
    modified = true;
  }

  // Fix typo in _snDict if present
  if (s.includes('"অটো पे":"ऑटो पे"')) {
    s = s.replace('"অটো पे":"ऑटो पे"', '"অটো পে":"ऑटो পে"');
    modified = true;
  }

  // 3. Ensure Gopay (Gateway Pay) only shows for BDT
  const oldGopayCond = `(activeCurrency==="BDT"||(_snCurInfo&&_snCurInfo.code==="BDT"))&&o.jsxs("button",{type:"button","aria-pressed":depCh==="gopay"`;
  const newGopayCond = `(activeCurrency==="BDT")&&o.jsxs("button",{type:"button","aria-pressed":depCh==="gopay"`;
  if (s.includes(oldGopayCond)) {
    s = s.replace(oldGopayCond, newGopayCond);
    modified = true;
  }

  // 4. Dynamic active channel count
  const oldChanCount = `o.jsx("span",{style:{fontSize:"10.5px",fontWeight:700,color:"#64748b"},children:"২টি মাধ্যম সক্রিয়"})`;
  const newChanCount = `o.jsx("span",{style:{fontSize:"10.5px",fontWeight:700,color:"#64748b"},children:activeCurrency==="BDT"?"২টি মাধ্যম সক্রিয়":(snT("১টি মাধ্যম সক্রিয়")||"1 Method Active")})`;
  if (s.includes(oldChanCount)) {
    s = s.replace(oldChanCount, newChanCount);
    modified = true;
  }

  // 5. Wallet method filtering for non-BDT (only USDT)
  const oldFilter = `Bi.filter(E=>(depCh==="autopay"||depCh==="normal")?(E.id==="nagad"||E.id==="bkash"||E.id==="usdt"||E.id==="usdterc20"):(E.id==="nagad"||E.id==="bkash"))`;
  const newFilter = `Bi.filter(E=>activeCurrency!=="BDT"?(E.id==="usdt"||E.id==="usdterc20"):((depCh==="autopay"||depCh==="normal")?(E.id==="nagad"||E.id==="bkash"||E.id==="usdt"||E.id==="usdterc20"):(E.id==="nagad"||E.id==="bkash")))`;
  if (s.includes(oldFilter)) {
    s = s.replace(oldFilter, newFilter);
    modified = true;
  }

  // 6. Currency sync and auto-reset effect
  const oldEffMarker = `const _snCurInfo=(typeof window!=="undefined"&&window.SN_CURRENCIES&&window.SN_CURRENCIES[activeCurrency])?window.SN_CURRENCIES[activeCurrency]:{code:"BDT",symbol:"৳",flag:"🇧🇩",dial:"+880"};R.useEffect(()=>{if(typeof window!=="undefined"){window.__snSetReactCurrency=(c)=>{if(c){setActiveCurrency(c);setSignupCurrency(c)}};return()=>{delete window.__snSetReactCurrency}}},[]);`;
  const newEffMarker = `const _snCurInfo=(typeof window!=="undefined"&&window.SN_CURRENCIES&&window.SN_CURRENCIES[activeCurrency])?window.SN_CURRENCIES[activeCurrency]:{code:"BDT",symbol:"৳",flag:"🇧🇩",dial:"+880"};R.useEffect(()=>{if(typeof window!=="undefined"){window.__snSetReactCurrency=(c)=>{if(c){setActiveCurrency(c);setSignupCurrency(c)}};var _sc=()=>{var c=(window.snGetActiveCurrency?window.snGetActiveCurrency().code:null)||(typeof localStorage!=="undefined"?localStorage.getItem("sn777_currency"):null)||"BDT";if(c&&c!==activeCurrency){setActiveCurrency(c);setSignupCurrency(c);}};_sc();var _t=setInterval(_sc,250);return()=>{delete window.__snSetReactCurrency;clearInterval(_t);}}},[activeCurrency]);R.useEffect(()=>{if(activeCurrency!=="BDT"){if(depCh!=="autopay")setDepCh("autopay");if(Be!=="usdt"&&Be!=="usdterc20")Ac("usdt");}},[activeCurrency,depCh,Be]);`;
  if (s.includes(oldEffMarker)) {
    s = s.replace(oldEffMarker, newEffMarker);
    modified = true;
  }

  // 7. Remove banknote images from deposit amount options
  const oldBdtMap = `const isIphone=E.amount==="10000",isBike=E.amount==="15000",isBicycle=E.amount==="5000",isDep550=E.amount==="550",isTaka1000=E.amount==="1000",isTaka2000=E.amount==="2000",isTaka20000=E.amount==="20000",isTaka25000=E.amount==="25000";return o.jsxs("button",{type:"button",onClick:()=>fi(E.amount),className:\`sn-dep-amt-btn \${isIphone?"sn-dep-amt-btn--iphone":isBike?"sn-dep-amt-btn--bike":isBicycle?"sn-dep-amt-btn--bicycle":isDep550?"sn-dep-amt-btn--dep550":isTaka1000||isTaka2000||isTaka20000||isTaka25000?"sn-dep-amt-btn--taka1000":""} \${L?"sn-dep-amt-btn--active":""}\`,children:[isIphone||isBike||isBicycle||isDep550||isTaka1000||isTaka2000||isTaka20000||isTaka25000?o.jsxs("div",{className:"sn-dep-amt-iphone-row",children:[o.jsx("img",{src:isIphone?"/assets/images/iphone_vip_card_1795942583411.jpg":isBike?"/assets/images/sportbike_vip_card_1795943067748.jpg":isBicycle?"/assets/images/bicycle_vip_card_1795943285934.jpg":isTaka1000||isTaka2000||isTaka20000||isTaka25000?"https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEjcf_6E1Ual7yo7eCKbwjtGJzWQs19QzBr_YBUS1evutfwsMClIhBgr0Vycr_DRTbWPyCMvyo3uri-Yd2L-5KuxHNLJbnfq18FdDuWD7Pymk3M3AlngefkREzYGwHIYbw7PhDWTobITpLl0Fzfagm8XBZfKej1ZxbQWgF9RO6hc7P-96sX3rYBwQsn6eRX6/s464/images%20(4).jpeg":isDep550?"https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiIoIkc58z55PU2xxilWU_nxs-G8jgujK2BiGEkJDVXAwjT33bh1sDuLo0tbAmjgPtEhZm_OOezeuM572HVsEPIhgZw7g4dvJhNMFDFRA2fA9Q_m-G6ZVcwzS3MnxedwiQc8lrstRB687pc4BHlcIGKXZ7vgqWsyd8U5UmqhDe8yX2FIpZBGb8UKxxLNoqc/s588/images%20%283%29.jpeg":"/assets/images/500_taka_wooden_1795943856285.jpg",alt:isIphone?"iPhone Pro Max":isBike?"Sport Bike":isBicycle?"Sport Bicycle":isTaka1000||isTaka2000||isTaka20000||isTaka25000?"Banknote":isDep550?"500 Taka Note":"Note",referrerPolicy:"no-referrer",className:isIphone?"sn-dep-amt-iphone-img":isBike?"sn-dep-amt-bike-img":isBicycle?"sn-dep-amt-bicycle-img":isTaka1000||isTaka2000||isTaka20000||isTaka25000?"sn-dep-amt-taka1000-img":"sn-dep-amt-dep550-img",onError:ev=>{ev.currentTarget.style.display="none"}}),o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]})]}):o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]})`;
  const newBdtMap = `const isIphone=E.amount==="10000",isBike=E.amount==="15000",isBicycle=E.amount==="5000";return o.jsxs("button",{type:"button",onClick:()=>fi(E.amount),className:\`sn-dep-amt-btn \${isIphone?"sn-dep-amt-btn--iphone":isBike?"sn-dep-amt-btn--bike":isBicycle?"sn-dep-amt-btn--bicycle":""} \${L?"sn-dep-amt-btn--active":""}\`,children:[isIphone||isBike||isBicycle?o.jsxs("div",{className:"sn-dep-amt-iphone-row",children:[o.jsx("img",{src:isIphone?"/assets/images/iphone_vip_card_1795942583411.jpg":isBike?"/assets/images/sportbike_vip_card_1795943067748.jpg":"/assets/images/bicycle_vip_card_1795943285934.jpg",alt:isIphone?"iPhone Pro Max":isBike?"Sport Bike":"Sport Bicycle",referrerPolicy:"no-referrer",className:isIphone?"sn-dep-amt-iphone-img":isBike?"sn-dep-amt-bike-img":"sn-dep-amt-bicycle-img",onError:ev=>{ev.currentTarget.style.display="none"}}),o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]})]}):o.jsxs("span",{className:"sn-dep-amt-val",children:["৳",E.displayOrig]})`;
  if (s.includes(oldBdtMap)) {
    s = s.replace(oldBdtMap, newBdtMap);
    modified = true;
  }

  // 8. Fix ReferenceError for isDep550 and isTaka1000 in BDT bonus total label
  const oldBonusTotal = `:isDep550?"পাবেন ৳১,১০০":isTaka1000?"পাবেন ৳২,০০০":["পাবেন ৳",E.total]`;
  const newBonusTotal = `:E.amount==="550"?"পাবেন ৳১,১০০":E.amount==="1000"?"পাবেন ৳২,০০০":["পাবেন ৳",E.total]`;
  if (s.includes(oldBonusTotal)) {
    s = s.replace(oldBonusTotal, newBonusTotal);
    modified = true;
  }

  if (modified) {
    fs.writeFileSync(filePath, s, "utf8");
    console.log(`[patch_currency_filter] Updated ${filePath}`);
  }
}

["public/assets/index-sn777-v13-nagad.js", "dist/assets/index-sn777-v13-nagad.js", "dist_backup/assets/index-sn777-v13-nagad.js"].forEach(patchFile);
console.log("[patch_currency_filter] Verified all targets.");
