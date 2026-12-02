// ============================================================
// api/logs.js
// GET /api/logs  (en-tête x-cle-admin: <clé>)
// Renvoie le journal des visites et des tentatives de mot de passe.
// Protégé par une clé séparée de celle du dossier : les personnes à
// qui tu donnes l'accès au dossier ne peuvent PAS lire le journal.
//
// ?format=csv  -> fichier CSV
// ?limite=500  -> nombre d'entrées (max 2000)
// ============================================================

import { lireManifeste } from '../lib/manifeste.js';
import { cleAdminValide } from '../lib/acces.js';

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
    const { donnees } = await lireManifeste('logs/connexions.json', []);
    const tous = Array.isArray(donnees) ? donnees.slice().reverse() : [];
    const limite = Math.min(Math.max(Number(req.query.limite) || 500, 1), 2000);
    const selection = tous.slice(0, limite);

    res.setHeader('Cache-Control', 'no-store');

    if (String(req.query.format || '').toLowerCase() === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="logs-site.csv"');
      return res.status(200).send(versCsv(selection));
    }

    return res.status(200).json({ total: tous.length, logs: selection });
  } catch (erreur) {
    console.error(erreur);
    return res.status(500).json({ erreur: erreur.message || 'Lecture du journal impossible.' });
  }
}
