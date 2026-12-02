// ============================================================
// lib/acces.js
// Protection par mot de passe d'un dossier + journal des visites.
//
// Principe :
//   - le mot de passe n'est JAMAIS écrit en clair dans le code :
//     on stocke seulement son empreinte SHA-256 ;
//   - une connexion réussie crée un jeton de session aléatoire,
//     enregistré sur Vercel Blob et posé dans un cookie HttpOnly ;
//   - chaque visite et chaque tentative de mot de passe est
//     journalisée avec l'IP et la localisation fournies par Vercel.
//
// Variables d'environnement facultatives (Vercel → Settings →
// Environment Variables) :
//   MOT_DE_PASSE_ETHANAEL : remplace le mot de passe du dossier "moi"
//   CLE_ADMIN_LOGS        : remplace la clé de la page /logs.html
// ============================================================

import crypto from 'node:crypto';
import { put } from '@vercel/blob';
import { lireManifeste } from './manifeste.js';

// Dossiers protégés : id → empreinte SHA-256 du mot de passe.
// Pour changer le mot de passe sans toucher au code, définis la
// variable MOT_DE_PASSE_ETHANAEL sur Vercel.
const DOSSIERS_PROTEGES = {
  moi: {
    nom: 'Ethanaël',
    hash: '68f8926fdcdaecba252cee63736b62b21bab6b565ad0f58c6db33d6855e65d73',
  },
};

const DUREE_SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 jours
const PREFIXE_COOKIE = 'acces_';

export function dossierEstProtege(dossier) {
  return Object.prototype.hasOwnProperty.call(DOSSIERS_PROTEGES, dossier);
}

export function nomDossierProtege(dossier) {
  return DOSSIERS_PROTEGES[dossier] ? DOSSIERS_PROTEGES[dossier].nom : '';
}

function sha256(texte) {
  return crypto.createHash('sha256').update(String(texte), 'utf8').digest('hex');
}

function egalConstant(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Vérifie le mot de passe d'un dossier protégé. */
export function motDePasseValide(dossier, motDePasse) {
  const reglage = DOSSIERS_PROTEGES[dossier];
  if (!reglage) return false;

  const depuisEnv = process.env.MOT_DE_PASSE_ETHANAEL;
  if (depuisEnv) return egalConstant(motDePasse, depuisEnv);

  return egalConstant(sha256(motDePasse), reglage.hash);
}

/* ---------------- Sessions ---------------- */

function nomCookie(dossier) {
  return PREFIXE_COOKIE + dossier;
}

function lireCookies(req) {
  const brut = String(req.headers.cookie || '');
  const resultat = {};
  for (const partie of brut.split(';')) {
    const index = partie.indexOf('=');
    if (index === -1) continue;
    const cle = partie.slice(0, index).trim();
    if (cle) {
      try {
        resultat[cle] = decodeURIComponent(partie.slice(index + 1).trim());
      } catch (e) {
        resultat[cle] = partie.slice(index + 1).trim();
      }
    }
  }
  return resultat;
}

function tokenDepuisRequete(req, dossier) {
  const token = lireCookies(req)[nomCookie(dossier)];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return token;
}

/** Crée une session et renvoie son jeton. */
export async function creerSession(dossier, req) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = {
    dossier,
    cree: new Date().toISOString(),
    expire: new Date(Date.now() + DUREE_SESSION_MS).toISOString(),
    ip: ipDepuisRequete(req),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
  };

  await put(`sessions/${token}.json`, JSON.stringify(session), {
    access: 'public',
    contentType: 'application/json',
    addRandomSuffix: false,
    cacheControlMaxAge: 60,
  });

  return { token, session };
}

/** Renvoie la session si elle existe et n'est pas expirée, sinon null. */
export async function sessionValide(req, dossier) {
  const token = tokenDepuisRequete(req, dossier);
  if (!token) return null;

  try {
    const { donnees } = await lireManifeste(`sessions/${token}.json`, null);
    if (!donnees || donnees.dossier !== dossier) return null;
    if (!donnees.expire || Date.parse(donnees.expire) <= Date.now()) return null;
    return donnees;
  } catch (e) {
    console.error('Vérification de session impossible :', e);
    return null;
  }
}

/** true si le dossier est libre, ou si le visiteur a une session valide. */
export async function accesAutorise(req, dossier) {
  if (!dossierEstProtege(dossier)) return true;
  return Boolean(await sessionValide(req, dossier));
}

/** En-tête Set-Cookie de la session. */
export function cookieSession(dossier, token, req) {
  const maxAge = Math.floor(DUREE_SESSION_MS / 1000);
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = proto === 'https' ? '; Secure' : '';
  return `${nomCookie(dossier)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/* ---------------- IP / localisation ---------------- */

export function ipDepuisRequete(req) {
  const transmise = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const ip =
    transmise ||
    String(req.headers['x-real-ip'] || '').trim() ||
    (req.socket && req.socket.remoteAddress) ||
    '';
  return ip.replace(/^::ffff:/, '');
}

function decoder(valeur) {
  try {
    return decodeURIComponent(String(valeur || ''));
  } catch (e) {
    return String(valeur || '');
  }
}

function nombreOuNull(valeur) {
  if (valeur === undefined || valeur === null || valeur === '') return null;
  const n = Number(valeur);
  return Number.isFinite(n) ? n : null;
}

/**
 * Récupère les infos de la requête. Sur Vercel, les en-têtes
 * x-vercel-ip-* donnent le pays, la région, la ville et les
 * coordonnées approximatives, sans appel externe.
 */
export function infosRequete(req) {
  const h = req.headers || {};
  return {
    ip: ipDepuisRequete(req),
    pays: String(h['x-vercel-ip-country'] || '').toUpperCase(),
    region: decoder(h['x-vercel-ip-country-region']),
    ville: decoder(h['x-vercel-ip-city']),
    latitude: nombreOuNull(h['x-vercel-ip-latitude']),
    longitude: nombreOuNull(h['x-vercel-ip-longitude']),
    fuseau: decoder(h['x-vercel-ip-timezone']),
    userAgent: String(h['user-agent'] || '').slice(0, 400),
  };
}

/** Détecte les robots / aperçus de liens pour ne pas polluer le journal. */
export function estRobot(userAgent) {
  return /bot|crawl|spider|slurp|bingpreview|headless|monitor|curl|wget|python-requests|facebookexternalhit|whatsapp|telegram|discord/i.test(
    String(userAgent || '')
  );
}

/* ---------------- Journal ---------------- */

/**
 * Ajoute une entrée au journal.
 *
 * Chaque entrée est un fichier séparé (logs/<horodatage>-<aléa>.json).
 * C'est volontaire : un fichier unique réécrit à chaque visite subit le
 * cache CDN de Vercel Blob, et des visites rapprochées pouvaient se
 * perdre. Un fichier par entrée est immuable, donc toujours lisible.
 *
 * Un échec d'écriture ne doit jamais casser le site.
 */
export async function journaliser(entree) {
  try {
    const date = new Date();
    const identifiant = `${date.toISOString().replace(/[:.]/g, '-')}-${crypto
      .randomBytes(4)
      .toString('hex')}`;

    await put(`logs/${identifiant}.json`, JSON.stringify({ date: date.toISOString(), ...entree }), {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
      cacheControlMaxAge: 60,
    });
  } catch (e) {
    console.error('Journalisation impossible :', e);
  }
}

/** Vérifie la clé d'accès à la page /logs.html. */
export function cleAdminValide(cle) {
  const attendu = process.env.CLE_ADMIN_LOGS;
  if (attendu) return egalConstant(cle, attendu);
  // Empreinte SHA-256 de la clé par défaut (voir SECURITE.md).
  return egalConstant(
    sha256(cle),
    '57b1566b709bfeb4858ad17871698979374ee6380a4175f051e4f5659d2f5693'
  );
}
