/* Asks visitors from Europe before Google Analytics sets cookies (Bill, 2026-12-27). Everyone else: no question, no change.
   Loaded before the Google tag on every page. Until a visitor from these countries says yes, Google Analytics runs without cookies. */
(function () {
  "use strict";
  var EUROPE = ("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE " +   // EU
    "IS LI NO GB CH GP MQ GF RE YT MF").split(" ");                                                    // EEA, UK, Switzerland, French regions
  var KEY = "cotsl_cookies";
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  gtag("consent", "default", {
    ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied", region: EUROPE
  });
  if (saved() === "yes") gtag("consent", "update", { analytics_storage: "granted" });

  function choose(yes) {
    try { localStorage.setItem(KEY, yes ? "yes" : "no"); } catch (e) {}
    gtag("consent", "update", { analytics_storage: yes ? "granted" : "denied" });
    if (!yes) document.cookie.split(";").forEach(function (c) {
      var name = c.split("=")[0].trim();
      if (name.indexOf("_ga") !== 0) return;
      ["", "; domain=" + location.hostname, "; domain=." + location.hostname.replace(/^www\./, "")].forEach(function (d) {
        document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" + d;
      });
    });
    var bar = document.getElementById("cookie-bar");
    if (bar) bar.remove();
  }

  function ask(focus) {
    if (document.getElementById("cookie-bar")) return;
    var bar = document.createElement("section");
    bar.id = "cookie-bar"; bar.className = "cookie-bar"; bar.setAttribute("aria-label", "Cookies");
    var policy = location.pathname.indexOf("/tactics") === 0 ? "/tactics/privacy/" : "/privacy.html";
    bar.innerHTML = '<p>Can this site use cookies to count visits? They help show which pages people find useful. ' +
      'If you say no, Google Analytics runs without cookies. <a class="text-link" href="' + policy + '">Privacy policy</a></p>' +
      '<div><button type="button" class="btn">Allow cookies</button><button type="button" class="btn">No cookies</button></div>';
    var b = bar.querySelectorAll("button");
    b[0].onclick = function () { choose(true); };
    b[1].onclick = function () { choose(false); };
    document.body.appendChild(bar);
    if (focus) b[0].focus();
  }

  function inEurope(then) {   // the country comes from Cloudflare, on this same site; the time zone is the fallback
    function zone() { try { return /^(Europe|Arctic)\/|^Atlantic\/(Canary|Madeira|Azores|Reykjavik|Faroe)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) { return false; } }
    fetch("/cdn-cgi/trace").then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
      var m = /^loc=([A-Z]{2})$/m.exec(t);
      return m ? EUROPE.indexOf(m[1]) >= 0 : zone();
    }).catch(zone).then(function (yes) { if (yes) then(); });
  }

  function start() {
    var change = document.querySelectorAll("[data-cookie-choice]");
    if (saved() && !change.length) return;
    inEurope(function () {
      change.forEach(function (c) { c.hidden = false; c.querySelector("button").onclick = function () { ask(true); }; });
      if (!saved()) ask(false);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
