// ============================================================
// api/journaliser-visite.js
// POST /api/journaliser-visite  { page, provenance, sessionId }
// Enregistre une visite avec l'IP et la localisation Vercel.
// Appelé par js/visites.js sur chaque page du site.
// ============================================================

import { journaliser, infosRequete, estRobot } from '../lib/acces.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ erreur: 'Méthode non autorisée' });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    // Le site doit continuer à fonctionner même sans journal.
    return res.status(204).end();
  }

  const infos = infosRequete(req);

  // Les robots et les aperçus de liens ne sont pas des visiteurs.
  if (estRobot(infos.userAgent)) {
    return res.status(204).end();
  }

  const { page, provenance, sessionId } = req.body || {};

  await journaliser({
    type: 'visite',
    page: String(page || '').slice(0, 300),
    provenance: String(provenance || '').slice(0, 300),
    sessionId: String(sessionId || '').slice(0, 64),
    ...infos,
  });

  return res.status(204).end();
}
