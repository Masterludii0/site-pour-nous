/* ============================================================
   VISITES.JS — journalise chaque visite du site
   Envoie la page, la provenance et un identifiant de session à
   /api/journaliser-visite. Le serveur ajoute l'IP et la
   localisation (en-têtes Vercel) : elles ne passent pas par le
   navigateur et ne peuvent donc pas être falsifiées par le client.
   ============================================================ */

(function () {
  "use strict";

  try {
    var CLE_SESSION = "visite_session_id";
    var sessionId = sessionStorage.getItem(CLE_SESSION);

    if (!sessionId) {
      if (window.crypto && typeof window.crypto.randomUUID === "function") {
        sessionId = window.crypto.randomUUID();
      } else {
        sessionId = String(Date.now()) + "-" + Math.random().toString(16).slice(2);
      }
      sessionStorage.setItem(CLE_SESSION, sessionId);
    }

    var donnees = JSON.stringify({
      page: window.location.pathname + window.location.search,
      provenance: document.referrer || "",
      sessionId: sessionId,
    });

    if (navigator.sendBeacon) {
      var blob = new Blob([donnees], { type: "application/json" });
      navigator.sendBeacon("/api/journaliser-visite", blob);
    } else {
      fetch("/api/journaliser-visite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: donnees,
        keepalive: true,
      }).catch(function () {});
    }
  } catch (e) {
    // Le journal ne doit jamais gêner la navigation.
  }
})();
