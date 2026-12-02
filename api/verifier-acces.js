// ============================================================
// api/verifier-acces.js
// GET /api/verifier-acces?dossier=moi  ->  { autorise: bool }
// Permet à dossier.html de savoir s'il faut afficher le cadenas.
// ============================================================

import { dossierEstProtege, accesAutorise } from '../lib/acces.js';

export default async function handler(req, res) {
  const dossier = String(req.query.dossier || '');

  res.setHeader('Cache-Control', 'no-store');

  if (!dossierEstProtege(dossier)) {
    return res.status(200).json({ autorise: true, protege: false });
  }

  const autorise = await accesAutorise(req, dossier);
  return res.status(200).json({ autorise, protege: true });
}
