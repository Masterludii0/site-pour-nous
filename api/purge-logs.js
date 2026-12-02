// ============================================================
// api/purge-logs.js  (temporaire — à supprimer après usage)
// Vide le journal. Protégé par la clé d'administration.
// ============================================================

import { list, del } from '@vercel/blob';
import { cleAdminValide } from '../lib/acces.js';

export default async function handler(req, res) {
  const cle = String(req.query.cle || req.headers['x-cle-admin'] || '');
  if (!cleAdminValide(cle)) {
    return res.status(401).json({ erreur: 'Clé incorrecte.' });
  }

  try {
    const { blobs } = await list({ prefix: 'logs/', limit: 1000 });
    if (blobs.length) {
      await del(blobs.map((blob) => blob.url));
    }
    return res.status(200).json({ supprimes: blobs.length });
  } catch (erreur) {
    console.error(erreur);
    return res.status(500).json({ erreur: erreur.message || 'Purge impossible.' });
  }
}
