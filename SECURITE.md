# Sécurité — dossier privé et journal des visites

Ce fichier résume ce qui a été ajouté au site et comment le modifier.

## 1. Dossier « Ethanaël » protégé par mot de passe

- Le dossier `Ethanaël` (id `moi`) demande maintenant un mot de passe
  quand on clique dessus.
- Le mot de passe actuel t'a été communiqué séparément (il n'est pas
  écrit dans ce dépôt, qui est public).
- Il n'est **pas** écrit en clair dans le code : seul son empreinte
  SHA-256 est stockée, et la vérification se fait côté serveur
  (`api/acces-dossier.js`). Impossible de le lire dans le code source
  du site.
- Une connexion réussie pose un cookie de session valable **30 jours**
  sur l'appareil du visiteur. Il n'aura donc pas à le retaper à chaque
  visite.
- Le contenu du dossier est aussi protégé côté serveur : sans le mot de
  passe, `/api/medias?dossier=moi` ne renvoie rien, et on ne peut ni
  ajouter, ni commenter, ni aimer un média de ce dossier.

### Changer le mot de passe

Deux méthodes :

1. **Sans toucher au code (recommandé)** — Dans Vercel :
   `Settings → Environment Variables`, ajoute
   `MOT_DE_PASSE_ETHANAEL` avec le nouveau mot de passe, puis redéploie.
2. **Dans le code** — Remplace l'empreinte dans `lib/acces.js`
   (`DOSSIERS_PROTEGES.moi.hash`) par le SHA-256 du nouveau mot de passe.

Pour calculer un SHA-256 :

```bash
node -e "console.log(require('crypto').createHash('sha256').update('NOUVEAU_MOT_DE_PASSE').digest('hex'))"
```

## 2. Journal des visites et des tentatives

Chaque visite du site et chaque tentative de mot de passe est
enregistrée sur Vercel Blob, dans un petit fichier par entrée
(`logs/<horodatage>.json`), avec :

- la date et l'heure ;
- le type (`visite` ou `mot-de-passe`) ;
- le résultat (réussi / échec / bloqué) ;
- l'**adresse IP** ;
- la **localisation** fournie par Vercel : pays, région, ville,
  latitude/longitude approximatives, fuseau horaire ;
- le navigateur (user-agent), la page visitée et la provenance.

Les robots et les aperçus de liens (WhatsApp, etc.) sont ignorés.

### Consulter le journal

Ouvre : **`https://site-pour-nous.vercel.app/logs.html`**

La clé d'administration t'a été communiquée séparément (elle n'est pas
écrite dans ce dépôt public).

> Cette clé est **différente** du mot de passe du dossier : les
> personnes à qui tu donnes l'accès au dossier ne peuvent pas lire le
> journal (donc pas voir les IP des autres).

Depuis la page, tu peux filtrer, rechercher une IP / une ville, et
télécharger le journal en CSV (ouvrable dans Excel).

### Changer la clé d'administration

Dans Vercel : `Settings → Environment Variables`, ajoute
`CLE_ADMIN_LOGS` avec la nouvelle clé, puis redéploie.

## 3. Variables d'environnement

| Variable | Rôle | Obligatoire |
| --- | --- | --- |
| `BLOB_READ_WRITE_TOKEN` | Stockage des manifestes, sessions et journal | Déjà présente |
| `MOT_DE_PASSE_ETHANAEL` | Remplace le mot de passe du dossier | Facultative |
| `CLE_ADMIN_LOGS` | Remplace la clé de `/logs.html` | Facultative |

## 4. Limites à connaître

- Le mot de passe protège l'accès au dossier et à son API. Les fichiers
  eux-mêmes sont hébergés sur Cloudflare R2 avec une adresse publique :
  une personne qui posséderait déjà le lien direct d'une photo pourrait
  encore l'ouvrir. Pour une confidentialité totale, il faudrait servir
  les médias via des URL signées.
- Chaque entrée est un fichier séparé : rien n'est écrasé. La page
  `/logs.html` affiche les 1 000 entrées les plus récentes ; les plus
  anciennes restent stockées sur Vercel Blob.
- Les adresses IP et la localisation sont des données personnelles.
  Pense à prévenir les visiteurs (par exemple une petite mention sur le
  site) et à ne pas conserver le journal plus longtemps que nécessaire.
- La limite de tentatives est une protection légère en mémoire : elle
  ralentit les essais en boucle mais ne remplace pas un vrai pare-feu.
  Le mot de passe étant long et complexe, le risque reste très faible.

## 5. Déploiement

Le site est hébergé sur Vercel et redéploie automatiquement à chaque
`push` sur la branche `main` du dépôt GitHub. Après avoir poussé les
changements :

1. vérifie que le déploiement est terminé dans Vercel ;
2. ouvre le site, clique sur « Ethanaël » et teste le mot de passe ;
3. ouvre `/logs.html`, entre la clé et vérifie que les visites
   apparaissent.
