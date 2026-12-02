// ============================================================
// api/acces-dossier.js
// POST /api/acces-dossier  { dossier, motDePasse }
// Vérifie le mot de passe d'un dossier protégé, journalise la
// tentative (IP + localisation) et pose un cookie de session.
// ============================================================

import {
  dossierEstProtege,
  motDePasseValide,
  creerSession,
  cookieSession,
  journaliser,
  infosRequete,
} from '../lib/acces.js';

// Petite limite en mémoire pour ralentir les essais en boucle.
// (Un redémarrage de fonction remet le compteur à zéro : c'est une
// gêne, pas une protection absolue — le mot de passe est solide.)
const TENTATIVES = new Map();
const FENETRE_MS = 15 * 60 * 1000;
const MAX_TENTATIVES = 8;

function etatTentatives(ip) {
  const maintenant = Date.now();
  const entree = TENTATIVES.get(ip);
  if (!entree || maintenant - entree.debut > FENETRE_MS) {
    return { debut: maintenant, nombre: 0 };
  }
  return entree;
}

function tropDeTentatives(ip) {
  return etatTentatives(ip).nombre >= MAX_TENTATIVES;
}

function enregistrerEchec(ip) {
  if (TENTATIVES.size > 2000) TENTATIVES.clear();
  const etat = etatTentatives(ip);
  etat.nombre += 1;
  TENTATIVES.set(ip, etat);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ erreur: 'Méthode non autorisée' });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({
      erreur: 'BLOB_READ_WRITE_TOKEN est absent sur ce déploiement.',
    });
  }

  const { dossier, motDePasse } = req.body || {};

  if (!dossierEstProtege(dossier)) {
    return res.status(400).json({ erreur: 'Dossier inconnu' });
  }

  const infos = infosRequete(req);

  if (tropDeTentatives(infos.ip)) {
    await journaliser({
      type: 'mot-de-passe',
      dossier,
      succes: false,
      bloque: true,
      ...infos,
    });
    return res.status(429).json({
      erreur: 'Trop de tentatives. Réessaie dans quelques minutes.',
    });
  }

  const valide = motDePasseValide(dossier, String(motDePasse || ''));

  await journaliser({
    type: 'mot-de-passe',
    dossier,
    succes: valide,
    bloque: false,
    ...infos,
  });

  if (!valide) {
    enregistrerEchec(infos.ip);
    return res.status(401).json({ erreur: 'Mot de passe incorrect.' });
  }

  const { token } = await creerSession(dossier, req);
  res.setHeader('Set-Cookie', cookieSession(dossier, token, req));
  return res.status(200).json({ succes: true });
}
