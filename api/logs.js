// ============================================================
// api/logs.js
// GET /api/logs  (en-tête x-cle-admin: <clé>)
// Renvoie le journal des visites et des tentatives de mot de passe.
// Protégé par une clé séparée de celle du dossier : les personnes à
// qui tu donnes l'accès au dossier ne peuvent PAS lire le journal.
//
// Le journal est stocké en append-only : une entrée = un fichier
// logs/<horodatage>-<aléa>.json. On liste les plus récents puis on
// lit leur contenu par petits lots.
//
// ?format=csv  -> fichier CSV
// ?limite=200  -> nombre d'entrées (max 1000)
// ============================================================

import { list } from '@vercel/blob';
import { cleAdminValide } from '../lib/acces.js';

const MAX_ENTREES = 1000;
const TAILLE_LOT = 20;

function echapperCsv(valeur) {
  const texte = valeur === null || valeur === undefined ? '' : String(valeur);
  return `"${texte.replace(/"/g, '""')}"`;
}

function versCsv(logs) {
  const colonnes = [
    'date',
    'type',
    'succes',
    'bloque',
    'dossier',
    'page',
    'provenance',
    'ip',
    'pays',
    'region',
    'ville',
    'latitude',
    'longitude',
    'fuseau',
    'sessionId',
    'userAgent',
  ];
  const lignes = [colonnes.join(',')];
  for (const log of logs) {
    lignes.push(colonnes.map((colonne) => echapperCsv(log[colonne])).join(','));
  }
  return '\uFEFF' + lignes.join('\r\n');
}

/** Lit le contenu des fichiers par lots pour ne pas saturer le réseau. */
async function lireEntrees(blobs) {
  const entrees = [];

  for (let i = 0; i < blobs.length; i += TAILLE_LOT) {
    const lot = blobs.slice(i, i + TAILLE_LOT);
    const contenus = await Promise.all(
      lot.map(async (blob) => {
        try {
          const reponse = await fetch(`${blob.url}?t=${Date.now()}`, { cache: 'no-store' });
          if (!reponse.ok) return null;
          return await reponse.json();
        } catch (e) {
          return null;
        }
      })
    );
    for (const contenu of contenus) {
      if (contenu && typeof contenu === 'object') entrees.push(contenu);
    }
  }

  return entrees;
}

export default async function handler(req, res) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({
      erreur: 'BLOB_READ_WRITE_TOKEN est absent sur ce déploiement.',
    });
  }

  const cle = String(req.query.cle || req.headers['x-cle-admin'] || '');
  if (!cleAdminValide(cle)) {
    return res.status(401).json({ erreur: 'Clé incorrecte.' });
  }

  try {
    const { blobs, hasMore } = await list({ prefix: 'logs/', limit: MAX_ENTREES });

    // On ignore l'ancien fichier manifeste (logs/connexions.json) : le
    // journal utilise désormais un fichier par entrée.
    const utiles = blobs
      .filter(
        (blob) =>
          blob.pathname !== 'logs/connexions.json' && blob.pathname.endsWith('.json')
      )
      .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

    const limite = Math.min(
      Math.max(Number(req.query.limite) || 200, 1),
      MAX_ENTREES
    );
    const selection = utiles.slice(0, limite);
    const logs = await lireEntrees(selection);

    res.setHeader('Cache-Control', 'no-store');

    if (String(req.query.format || '').toLowerCase() === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="logs-site.csv"');
      return res.status(200).send(versCsv(logs));
    }

    return res.status(200).json({
      total: utiles.length,
      tronque: Boolean(hasMore),
      logs,
    });
  } catch (erreur) {
    console.error(erreur);
    return res.status(500).json({ erreur: erreur.message || 'Lecture du journal impossible.' });
  }
}
