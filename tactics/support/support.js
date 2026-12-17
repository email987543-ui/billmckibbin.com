// Support page: the problem report form. First-party, no libraries, no analytics, no external requests
// other than the one report post. Text from the player is only ever put on the page with textContent.
(function () {
  "use strict";

  // The report function's address. It stays a placeholder until the Azure deploy has happened;
  // while it is unset the page shows "not open yet" and never posts.
  var REPORT_ENDPOINT = "REPLACE_WITH_SUBMITWEBREPORT_URL";

  var MAX_TEXT = 1000;
  var NUMBER_PATTERN = /^R-\d{8}-\d{4,}$/;

  var COPY = {
    empty: "Describe the problem before sending.",
    sending: "Sending your report",
    network: "The report was not sent because the connection failed. Your text is still here. Check your connection, then select Send report.",
    rateLimited: "Reports can't be accepted right now. Please try again later.",
    tryLater: "Something went wrong. Please try again later.",
    invalidText: "Please describe the problem in up to 1,000 characters.",
    invalidCategory: "Select a category.",
    noAge: "Select your age first."
  };

  function isOpen() {
    return typeof REPORT_ENDPOINT === "string" && /^https:\/\//.test(REPORT_ENDPOINT);
  }

  function byId(id) { return document.getElementById(id); }

  function init() {
    var form = byId("support-form");
    if (!form) return;
    var closed = byId("support-closed"), done = byId("support-done");
    var category = byId("support-category"), text = byId("support-text"), counter = byId("support-counter");
    var player = byId("support-player"), trap = byId("support-website");
    var adultFields = byId("adult-fields"), childLine = byId("support-child");
    var apple = byId("support-apple"), doneApple = byId("support-done-apple");
    var send = byId("support-send"), status = byId("support-status"), number = byId("support-number");
    var body = byId("support-body");
    var ageRadios = form.querySelectorAll('input[name="age"]');

    // Fails closed: only an explicit "13 or older" answer counts as an adult. No answer is treated as a child.
    function isChild() {
      for (var i = 0; i < ageRadios.length; i++) if (ageRadios[i].checked) return ageRadios[i].value !== "adult";
      return true;
    }
    function hasAnswered() {
      for (var i = 0; i < ageRadios.length; i++) if (ageRadios[i].checked) return true;
      return false;
    }

    function say(line, problem) {
      status.textContent = line;
      status.className = problem ? "support-status problem" : "support-status";
    }

    function refresh() {
      // A player who says they are a child gets one line and no form: nothing is collected or posted.
      var child = hasAnswered() && isChild();
      body.hidden = !hasAnswered() || child;
      childLine.hidden = !child;
      adultFields.hidden = isChild();
      var showApple = category.value === "purchase";
      apple.hidden = !showApple;
      if (doneApple) doneApple.hidden = !showApple;
      counter.textContent = String(text.value.length) + " / " + MAX_TEXT;
    }

    if (!isOpen()) {
      closed.hidden = false;
      form.hidden = true;
      return;
    }

    for (var i = 0; i < ageRadios.length; i++) ageRadios[i].addEventListener("change", refresh);
    category.addEventListener("change", refresh);
    text.addEventListener("input", refresh);
    refresh();

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (send.disabled) return;
      if (!hasAnswered()) { say(COPY.noAge, true); return; }

      if (isChild()) return;   // under 13: never post anything (the form is hidden; this guards the Enter key too)

      var body = { category: category.value, text: "", website: trap.value || "", claimedPlayerId: "" };
      body.text = String(text.value || "").trim().slice(0, MAX_TEXT);
      if (!body.text) { say(COPY.empty, true); return; }
      body.claimedPlayerId = String(player.value || "").trim().slice(0, 64);
      var ua = (typeof navigator !== "undefined" && navigator.userAgent) ? String(navigator.userAgent).slice(0, 150) : "";
      body.details = { deviceModel: ua };

      send.disabled = true;
      say(COPY.sending, false);
      var request;
      try {
        request = fetch(REPORT_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          credentials: "omit",
          referrerPolicy: "no-referrer"
        });
      } catch (e) {
        request = Promise.reject(e);
      }
      // A reply that is not JSON, or an HTTP error, is a server problem and not a lost connection.
      request.then(function (r) {
        if (!r || r.ok === false) return { mode: "try_later" };
        return r.json().then(function (a) { return a; }, function () { return { mode: "try_later" }; });
      }).then(function (answer) {
        send.disabled = false;
        var mode = answer && answer.mode;
        if (mode === "received") {
          var n = answer.reportNumber;
          var shown = (typeof n === "string" && NUMBER_PATTERN.test(n)) ? n : "";
          number.textContent = shown;
          form.hidden = true;
          done.hidden = false;
          say("", false);
          if (done.focus) done.focus();
        } else if (mode === "rate_limited") say(COPY.rateLimited, true);
        else if (mode === "invalid_text") say(COPY.invalidText, true);
        else if (mode === "invalid_category") say(COPY.invalidCategory, true);
        else say(COPY.tryLater, true);
      }).catch(function () {
        send.disabled = false;
        say(COPY.network, true);
      });
    });
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  }
})();
