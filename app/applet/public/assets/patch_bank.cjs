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
    { id: "bkash", name: snT("বিকাশ"), sub: "bKash Personal", color: "#e2136e", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEi4UEkhLBUdrPpR2LIahMVOX-QLJ1WG4J1qhr1UUXqDsJYu30zIBFnIuzxDCs5GXkxhvfbjYiiWUNi8hxAFjGCVyntU1_eJ0aGlAjBCPy_0sUgYbyViV9dinzv32zD9fJrdTHUv-sWXy-3AVQwxByAJYVKepxzGIOs6eri4O_UgKPUxSa5Gqkm_t4AbMuny/s554/images%20(18).jpeg" },
    { id: "nagad", name: snT("নগদ"), sub: "Nagad Personal", color: "#f7941d", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEi-QTVs9eBas6GpK2ydqhcGMQylNU_pN-s36BYRmohiHGhQ1WatvM-iqpa1sjGrZIMl2qw0UNhtBFMeNATQy3PJW5z8Eet99916DdaTFQ7fXTGyfEthPITh57pDMhcU4aPXAVvXwMNCmF_h5xSOBP_tRoUzfED_jRU-tzOU0vJx19y_FYAe6C-7Z_7ajilj/s447/images%20(1).png" },
    { id: "rocket", name: snT("রকেট"), sub: "Rocket Personal", color: "#8c3494", logo: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%238c3494'/%3E%3Cpath d='M50 14L24 38l-10-4L50 14z' fill='%23ffffff'/%3E%3Cpath d='M50 14L38 50l-14-12L50 14z' fill='%23e9d5ff'/%3E%3Cpath d='M24 38l4 10 6-6-10-4z' fill='%23c084fc'/%3E%3C/svg%3E" }
  ] : [
    { id: "usdt", name: "USDT (TRC20)", sub: "TRC20 Network", color: "#26a17b", logo: "https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiHxTVmsPhoRbueBw4UlOC24trYfdbAa8V_zAz6AoOAQD3vhfoxeSapZE0UNEOENAd9dyFA6tyQDPrpBR2P3q45b-pndVzH-kyZSrNUTxhc3nl40A_KpS_vAMNeQZE-R0dCOFydOz-JXDqcKbTNAR8WnCAdWbjXj6XBR3QS1c2tIq_2QWdOc0gqKg_HjgA9/s785/Screenshot_20261130-205654~2.jpg" },
    { id: "usdterc20", name: "USDT (ERC20)", sub: "ERC20 Network", color: "#26a17b", logo: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4QCmRXhpZgAASUkqAAgAAAAEABIBAwABAAAAAQAAADEBAgAHAAAAPgAAABICAwACAAAAAgACAGmHBAABAAAARgAAAAAAAABQaWNhc2EAAAQAAJAHAAQAAAAwMjIwAqAEAAEAAADEAAAAA6AEAAEAAADEAAAAIKQCACEAAAB8AAAAAAAAADBhM2NlOWQxNjdjNDkwYWYwMDAwMDAwMDAwMDAwMDAwAAD/2wCEAAMCAgYICAcICAYICAgIBQUHBQUFBQUHCAYFBwcHBgcFBQUIBgYFBQYGBQUGBgoHBQcICQkJBgULDQoIDQYICQgBAwQEBgUGBgUFCBAGBgYQDQgICAgLCAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICP/AABEIAMQAxAMBEQACEQEDEQH/xAAdAAEAAAcBAQAAAAAAAAAAAAAAAQMEBQYHCAkC/8QASxAAAQMBAwYICgUJCQEAAAAAAAIDBAUBBxIGCBETI0MUISIxM1NUdAkVJDRBQkRzhLMyY2RxtFJVYoGCg6PE1CVRYWWRk5Sy0Rb/xAAYAQEBAQEBAAAAAAAAAAAAAAAAAwECBP/EABcRAQEBAQAAAAAAAAAAAAAAAAABETH/2gAMAwEAAhEDEQA/APVMAAAAAAENAEpbgNUUisJsKYnqjcrOk1iU5Pct4sQFO7i9ID7gJnCnLAJjdTXZ6SQrWqx/eBWtyk28wV1U6AIgAAAAAAAAAAAAAlOO6ALTJrP5IefaonHVKNNfBR2AAAAAAJgYIfcHGqhuqOWA2rtGnpVxesHoVwAAAAAAAAAAAoZM9KQmssmUpQY+CoAAAAABxjnQZ0b9NqEB6KvHGgVPBUEI0YJdmq1E2z9WkDrfJbKhibGYlxnEux5LDL0d/rGQLuAAAAIcr0EhcYVU9FoF1adTbzBVOAAAAAAAAoZk7QBYXXdISRNAoAAAAA1hf1eX4viKsaV5Q/rmY/1fXyAPNzOL8xZt+3sr/ggbo8G/nD6tSqDKVxK1z1Ecc3b2+jgehGq4tPqgfQAAAJgYKunTtFoVK1tsSB9gAAAABSTZOFJ3E6x513SdMRAAAAAABSzZ7bTbjzikpQ23jccJquFbzcvHKhLeftVydZgjt9WyYNBZw/mLff2fkgaBolUdYeZfZcU26y4y9Hcb3bxo9m82++5qvUtmYlSUvJ2NTYb3c0ok2oAAAAAAkKunTlWW8YayAKAAABJdd0WAWGbKxKKpJAAAAAAAAHN+dFeWqyzxeypOL6c/V/wY5JVzf/2A1dnD+Yt9/Z+SBzmB0HmV5wSqFVW0POK4BNc4NPR1fUVAqk9dG3U22JtsViSro3AJwAAAAEwMF4pM7TZotCq5gAIWAWWrSuPQHnvVvKuwAAAAAAGL3kZbt0+G5IV9NPIiN9ZNA4Qq1UdeccdcViW45jkOElVMBq7OH8xb7+z8kDnTg==" }
  ];`;

if (code.includes('var availableMethods = [')) {
  code = code.replace(oldBankHeader, newBankHeader);
  console.log("Replaced bank header");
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
  console.log("Replaced handleSave");
}

// Now update Deposit Section:
// 1. Hide Gateway Pay when activeCurrency !== "BDT" and force autopay & usdt
// Let's check where the deposit method buttons and wallet buttons are rendered.
// In deposit section:
// We can add a useEffect right after state hooks or inside deposit component to force activeCurrency !== "BDT" -> depCh="autopay", Be in ["usdt","usdterc20"] ? Be : "usdt".

fs.writeFileSync('public/assets/index-sn777-v13-nagad.js', code, 'utf8');
console.log("Patch completed successfully.");
