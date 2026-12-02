/* ============================================================
   DOSSIER-CONTENT.JS — page dossier.html
   - Charge les médias du dossier via /api/medias (synchronisé)
   - Grille : juste le média, sans titre/description visibles
   - Clic sur un média -> lightbox avec titre + description
   - Bouton "+" -> formulaire -> upload direct vers Cloudflare R2
     (10 Go gratuits) via une URL signée -> confirmation via
     /api/confirmer-media -> tout le monde voit le nouvel ajout au
     prochain chargement de la page.
   ============================================================ */

(function () {
  "use strict";

  // Limites d'envoi (le serveur les vérifie aussi) ---------------
  const MAX_FICHIER_OCTETS = 1.2 * 1024 ** 3; // 1,2 Go

  const TYPES_PAR_EXTENSION = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    mp4: "video/mp4",
    m4v: "video/mp4",
    // Un .mov est enregistré comme "video/mp4" : le contenu d'un .mov
    // (iPhone) et d'un .mp4 est le même format. Servi comme
    // "video/quicktime", Chrome/Edge refusent de le lire dans la page et
    // le téléchargent à la place.
    mov: "video/mp4",
    webm: "video/webm",
  };

  // Certains navigateurs laissent le type du fichier vide (typique pour
  // les .mov) : on le déduit alors de l'extension.
  function devinerContentType(fichier) {
    if (fichier.type === "video/quicktime") return "video/mp4";
    if (fichier.type) return fichier.type;
    const extension = (fichier.name.split(".").pop() || "").toLowerCase();
    return TYPES_PAR_EXTENSION[extension] || "";
  }

  // Les commentaires viennent d'autres visiteurs : on neutralise tout
  // HTML avant de les afficher.
  function echapperHtml(valeur) {
    return String(valeur ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Envoi du fichier avec suivi de progression. XMLHttpRequest est utilisé
  // (plutôt que fetch) parce que fetch ne sait pas indiquer l'avancement
  // d'un envoi ; ça fonctionne aussi sur Safari/iPhone.
  function envoyerVersR2(url, fichier, contentType, surProgression) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-Type", contentType);
      xhr.upload.onprogress = (evenement) => {
        if (evenement.lengthComputable) {
          surProgression(Math.round((evenement.loaded / evenement.total) * 100));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`Le stockage a refusé le fichier (code ${xhr.status}).`));
      };
      xhr.onerror = () =>
        reject(
          new Error(
            "Connexion interrompue pendant l'envoi. Si ça se reproduit, vérifie la règle CORS du bucket Cloudflare R2."
          )
        );
      xhr.send(fichier);
    });
  }

  const params = new URLSearchParams(window.location.search);
  const personneId = params.get("personne");
  const dossierMeta = NOUVELLES_CONFIG.dossiers.find((d) => d.id === personneId);

  const titreEl = document.querySelector("[data-dossier-titre]");
  const grilleEl = document.querySelector("[data-dossier-grille]");
  const videEl = document.querySelector("[data-dossier-vide]");
  const fab = document.querySelector("[data-uploader-fab]");

  if (!dossierMeta) {
    if (titreEl) titreEl.textContent = "Dossier introuvable";
    if (videEl) {
      videEl.hidden = false;
      videEl.textContent = "Ce dossier n'existe pas (ou plus).";
    }
    if (fab) fab.hidden = true;
    return;
  }

  if (titreEl) titreEl.textContent = dossierMeta.nom;
  document.title = `${dossierMeta.nom} — Et maintenant ?`;

  /* ---------- Accès protégé (mot de passe) ---------- */
  const DOSSIERS_PROTEGES = ["moi"];
  const estProtege = DOSSIERS_PROTEGES.includes(dossierMeta.id);

  const accesModal = document.querySelector("[data-acces-modal]");
  const accesForm = document.querySelector("[data-acces-form]");
  const accesInput = document.querySelector("[data-acces-input]");
  const accesMessage = document.querySelector("[data-acces-message]");
  const accesSubmit = document.querySelector("[data-acces-submit]");

  if (fab && estProtege) fab.hidden = true;

  let mediasActuels = [];

  /* ---------- Chargement + rendu de la grille ---------- */
  function mediaCardHTML(media, index) {
    const src = echapperHtml(media.url);
    const inner =
      media.type === "video"
        ? `<video src="${src}" muted preload="metadata" class="media-card__media"></video>
           <span class="media-card__play" aria-hidden="true">▶</span>`
        : `<img src="${src}" alt="" loading="lazy" class="media-card__media">`;

    return `
      <figure class="media-card">
        <button type="button" class="media-card__trigger" data-media-index="${index}">
          ${inner}
        </button>
      </figure>
    `;
  }

  function renderGrid() {
    if (!mediasActuels.length) {
      grilleEl.innerHTML = "";
      videEl.hidden = false;
      videEl.textContent = "Rien pour l'instant. Sois le premier à ajouter un souvenir.";
      return;
    }
    videEl.hidden = true;
    grilleEl.innerHTML = mediasActuels.map(mediaCardHTML).join("");
  }

  async function chargerMedias() {
    try {
      const reponse = await fetch(`/api/medias?dossier=${encodeURIComponent(dossierMeta.id)}`);
      const donnees = await reponse.json();
      mediasActuels = (donnees.medias || []).sort((a, b) => new Date(b.date) - new Date(a.date));
    } catch (e) {
      mediasActuels = [];
    }
    renderGrid();
  }

  /* ---------- Cadenas : demande du mot de passe ---------- */
  function afficherVerrou() {
    if (!accesModal) return;
    accesModal.hidden = false;
    document.body.style.overflow = "hidden";
    if (fab) fab.hidden = true;
    if (grilleEl) grilleEl.innerHTML = "";
    if (videEl) videEl.hidden = true;
    if (accesInput) setTimeout(function () { accesInput.focus(); }, 60);
  }

  async function verifierAcces() {
    try {
      const reponse = await fetch(
        `/api/verifier-acces?dossier=${encodeURIComponent(dossierMeta.id)}`,
        { cache: "no-store" }
      );
      const donnees = await reponse.json();
      return Boolean(donnees.autorise);
    } catch (e) {
      return false;
    }
  }

  async function demarrer() {
    if (estProtege) {
      const autorise = await verifierAcces();
      if (!autorise) {
        afficherVerrou();
        return;
      }
    }
    if (fab) fab.hidden = false;
    chargerMedias();
  }

  if (accesForm) {
    accesForm.addEventListener("submit", async (evenement) => {
      evenement.preventDefault();
      const motDePasse = accesInput ? accesInput.value : "";
      if (!motDePasse) return;

      accesSubmit.disabled = true;
      accesMessage.textContent = "Vérification…";

      try {
        const reponse = await fetch("/api/acces-dossier", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dossier: dossierMeta.id, motDePasse }),
        });
        const donnees = await reponse.json().catch(() => ({}));
        if (!reponse.ok) throw new Error(donnees.erreur || "Mot de passe incorrect.");

        accesModal.hidden = true;
        document.body.style.overflow = "";
        accesInput.value = "";
        accesMessage.textContent = "";
        if (fab) fab.hidden = false;
        chargerMedias();
      } catch (erreur) {
        accesMessage.textContent = erreur.message || "Mot de passe incorrect.";
        if (accesInput) accesInput.select();
      } finally {
        accesSubmit.disabled = false;
      }
    });
  }

  demarrer();

  /* ---------- Lightbox : titre + description visibles seulement ici ---------- */
  const lightbox = document.querySelector(".lightbox");
  const imgEl = lightbox.querySelector(".lightbox__img");
  const videoEl = lightbox.querySelector(".lightbox__video");
  const lbTitleEl = lightbox.querySelector("[data-lightbox-title]");
  const lbDescEl = lightbox.querySelector("[data-lightbox-description]");
  const closeBtn = lightbox.querySelector(".lightbox__close");
  const likeBtn = lightbox.querySelector("[data-lightbox-like]");
  const likeIconEl = likeBtn.querySelector(".lightbox__like-icon");
  const likeCountEl = lightbox.querySelector("[data-lightbox-like-count]");
  const commentsListEl = lightbox.querySelector("[data-lightbox-comments]");
  const commentForm = lightbox.querySelector("[data-comment-form]");
  const commentAuteurInput = lightbox.querySelector("[data-comment-auteur]");
  const commentTexteInput = lightbox.querySelector("[data-comment-texte]");

  let mediaOuvert = null;

  /* ---------- Likes (mémorisés sur l'appareil pour éviter de se liker en boucle) ---------- */
  const LIKES_STORAGE_KEY = "mediasAimes";

  function lireMediasAimes() {
    try {
      const brut = localStorage.getItem(LIKES_STORAGE_KEY);
      return brut ? JSON.parse(brut) : [];
    } catch (e) {
      return [];
    }
  }

  function marquerAime(url, aime) {
    try {
      const liste = lireMediasAimes();
      const index = liste.indexOf(url);
      if (aime && index === -1) liste.push(url);
      if (!aime && index !== -1) liste.splice(index, 1);
      localStorage.setItem(LIKES_STORAGE_KEY, JSON.stringify(liste));
    } catch (e) {}
  }

  function renderLike(media) {
    const aime = lireMediasAimes().includes(media.url);
    likeBtn.classList.toggle("is-liked", aime);
    likeIconEl.textContent = aime ? "♥" : "♡";
    likeCountEl.textContent = typeof media.likes === "number" ? media.likes : 0;
  }

  function renderComments(media) {
    const commentaires = media.commentaires || [];
    if (!commentaires.length) {
      commentsListEl.innerHTML = `<li class="comment comment--vide">Aucun commentaire pour l'instant.</li>`;
      return;
    }
    commentsListEl.innerHTML = commentaires
      .map(
        (c) =>
          `<li class="comment"><span class="comment__auteur">${echapperHtml(c.auteur)}</span>${echapperHtml(c.texte)}</li>`
      )
      .join("");
  }

  function openLightbox(media) {
    mediaOuvert = media;
    if (media.type === "video") {
      videoEl.src = media.url;
      videoEl.hidden = false;
      imgEl.hidden = true;
      imgEl.src = "";
    } else {
      imgEl.src = media.url;
      imgEl.hidden = false;
      videoEl.hidden = true;
      videoEl.pause();
      videoEl.src = "";
    }
    lbTitleEl.textContent = media.titre || "";
    lbDescEl.textContent = media.description || "";
    lbDescEl.hidden = !media.description;
    renderLike(media);
    renderComments(media);
    commentForm.reset();
    lightbox.classList.add("is-open");
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    lightbox.classList.remove("is-open");
    document.body.style.overflow = "";
    videoEl.pause();
    videoEl.src = "";
    imgEl.src = "";
    mediaOuvert = null;
  }

  document.addEventListener("click", (e) => {
    const trigger = e.target.closest(".media-card__trigger");
    if (!trigger) return;
    const media = mediasActuels[Number(trigger.getAttribute("data-media-index"))];
    if (media) openLightbox(media);
  });

  closeBtn.addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && lightbox.classList.contains("is-open")) closeLightbox();
  });

  likeBtn.addEventListener("click", async () => {
    if (!mediaOuvert) return;
    const aimeActuellement = lireMediasAimes().includes(mediaOuvert.url);
    const nouvelEtat = !aimeActuellement;

    // Mise à jour immédiate à l'écran, sans attendre la réponse serveur.
    mediaOuvert.likes = Math.max(0, (mediaOuvert.likes || 0) + (nouvelEtat ? 1 : -1));
    marquerAime(mediaOuvert.url, nouvelEtat);
    renderLike(mediaOuvert);

    try {
      await fetch("/api/aimer-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dossier: dossierMeta.id,
          url: mediaOuvert.url,
          action: nouvelEtat ? "aimer" : "retirer",
        }),
      });
    } catch (erreur) {
      console.error("Like non enregistré :", erreur);
    }
  });

  commentForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!mediaOuvert) return;

    const auteur = commentAuteurInput.value.trim();
    const texte = commentTexteInput.value.trim();
    if (!auteur || !texte) return;

    const boutonEnvoyer = commentForm.querySelector("button");
    boutonEnvoyer.disabled = true;

    try {
      const reponse = await fetch("/api/commenter-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dossier: dossierMeta.id, url: mediaOuvert.url, auteur, texte }),
      });
      const donnees = await reponse.json();
      if (!reponse.ok) throw new Error(donnees.erreur || "Erreur");

      if (!Array.isArray(mediaOuvert.commentaires)) mediaOuvert.commentaires = [];
      mediaOuvert.commentaires.push(donnees.commentaire);
      renderComments(mediaOuvert);
      commentForm.reset();
    } catch (erreur) {
      console.error(erreur);
      window.alert("Le commentaire n'a pas pu être envoyé. Réessaie dans un instant.");
    } finally {
      boutonEnvoyer.disabled = false;
    }
  });

  /* ---------- Ajout d'un souvenir (bouton + / formulaire) ---------- */
  const modal = document.querySelector("[data-uploader-modal]");
  const form = document.querySelector("[data-uploader-form]");
  const fileInput = document.querySelector("[data-uploader-file]");
  const titreInput = document.querySelector("[data-uploader-titre]");
  const descriptionInput = document.querySelector("[data-uploader-description]");
  const messageEl = document.querySelector("[data-uploader-message]");
  const submitBtn = document.querySelector("[data-uploader-submit]");
  const closeUploaderBtn = document.querySelector("[data-uploader-close]");

  function openModal() {
    modal.hidden = false;
    messageEl.textContent = "";
  }

  function closeModal() {
    modal.hidden = true;
    form.reset();
  }

  fab.addEventListener("click", openModal);
  closeUploaderBtn.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) closeModal();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const fichier = fileInput.files[0];
    const titre = titreInput.value.trim();
    const description = descriptionInput.value.trim();

    if (!fichier) {
      messageEl.textContent = "Choisis une photo ou une vidéo.";
      return;
    }
    if (!titre) {
      messageEl.textContent = "Ajoute un titre.";
      return;
    }

    const contentType = devinerContentType(fichier);
    const type = contentType.startsWith("video") ? "video" : "image";

    // Vérification immédiate côté navigateur, pour répondre sans attendre.
    if (fichier.size > MAX_FICHIER_OCTETS) {
      const mo = Math.round(fichier.size / (1024 * 1024));
      const maxGo = (MAX_FICHIER_OCTETS / 1024 ** 3).toFixed(1).replace(".", ",");
      messageEl.textContent = `Ce fichier fait ${mo} Mo, le maximum est ${maxGo} Go. Compresse-le avant de l'envoyer.`;
      return;
    }

    submitBtn.disabled = true;

    // Étape 1 : demander au serveur une URL d'envoi signée pour Cloudflare R2.
    let signature;
    try {
      messageEl.textContent = "Préparation de l'envoi…";
      const reponse = await fetch("/api/r2-upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dossier: dossierMeta.id,
          nomFichier: fichier.name,
          contentType,
          taille: fichier.size,
        }),
      });
      const donnees = await reponse.json().catch(() => ({}));
      if (!reponse.ok) throw new Error(donnees.erreur || `Erreur ${reponse.status}`);
      signature = donnees;
    } catch (erreurSignature) {
      console.error("URL d'envoi refusée :", erreurSignature);
      messageEl.textContent = `Envoi impossible : ${erreurSignature.message}`;
      submitBtn.disabled = false;
      return;
    }

    // Étape 2 : envoyer le fichier directement à R2, avec la progression.
    try {
      await envoyerVersR2(signature.uploadUrl, fichier, contentType, (pourcentage) => {
        messageEl.textContent = `Envoi en cours… ${pourcentage} % — ne ferme pas la page.`;
      });
    } catch (erreurEnvoi) {
      console.error("Échec de l'envoi vers R2 :", erreurEnvoi);
      messageEl.textContent = `Échec de l'envoi : ${erreurEnvoi.message}`;
      submitBtn.disabled = false;
      return;
    }

    try {
      const reponse = await fetch("/api/confirmer-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dossier: dossierMeta.id,
          dossierNom: dossierMeta.nom,
          url: signature.publicUrl,
          type,
          titre,
          description,
          notifierEmail: window.getNotifEmail ? window.getNotifEmail() : null,
        }),
      });

      if (!reponse.ok) {
        const donnees = await reponse.json().catch(() => ({}));
        throw new Error(donnees.erreur || `Erreur ${reponse.status}`);
      }

      messageEl.textContent = "Ajouté !";
      await chargerMedias();
      setTimeout(closeModal, 700);
    } catch (erreurConfirmation) {
      console.error("Fichier envoyé mais non enregistré :", erreurConfirmation);
      messageEl.textContent = `Fichier envoyé mais pas enregistré : ${erreurConfirmation.message}`;
    } finally {
      submitBtn.disabled = false;
    }
  });
})();
