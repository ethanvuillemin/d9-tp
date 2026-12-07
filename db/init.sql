-- NotaDesk : schéma et données de démonstration.
-- TOUTES LES DONNÉES SONT FICTIVES : noms combinés au hasard, adresses et
-- communes inventées, e-mails en .test (domaine réservé), numéros de
-- téléphone dans une plage réservée à la fiction (06 39 98 xx xx).

SELECT setseed(0.42);

CREATE TABLE clients (
    id           serial PRIMARY KEY,
    civilite     text NOT NULL,
    prenom       text NOT NULL,
    nom          text NOT NULL,
    email        text NOT NULL,
    telephone    text NOT NULL,
    adresse      text NOT NULL,
    code_postal  text NOT NULL,
    ville        text NOT NULL
);

CREATE TABLE dossiers (
    id          serial PRIMARY KEY,
    reference   text NOT NULL UNIQUE,
    type_acte   text NOT NULL,
    statut      text NOT NULL,
    client_id   integer NOT NULL REFERENCES clients(id),
    notaire     text NOT NULL,
    montant     numeric(12, 2),
    ouvert_le   date NOT NULL,
    maj_le      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
    id           serial PRIMARY KEY,
    dossier_id   integer NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    nom_fichier  text NOT NULL,
    type_piece   text NOT NULL,
    taille_ko    integer NOT NULL,
    depose_le    timestamptz NOT NULL
);
CREATE INDEX documents_dossier_id_idx ON documents (dossier_id);

-- Volontairement SANS index sur dossier_id : la requête N+1 de la recherche
-- reste discrète à faible charge, mais coûte cher quand le trafic monte.
CREATE TABLE rendez_vous (
    id          serial PRIMARY KEY,
    dossier_id  integer NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    debut       timestamptz NOT NULL,
    objet       text NOT NULL,
    lieu        text NOT NULL
);

-- ---------------------------------------------------------------------------
-- Fonctions utilitaires de génération
-- ---------------------------------------------------------------------------
CREATE FUNCTION pick(arr text[]) RETURNS text LANGUAGE sql VOLATILE AS
$$ SELECT arr[1 + floor(random() * array_length(arr, 1))::int] $$;

CREATE FUNCTION sans_accent(s text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT translate(s, 'ÉÈÊËéèêëÀÂàâÎÏîïÔôÙÛÜùûüÇçŒœ- ', 'EEEEeeeeAAaaIIiiOoUUUuuuCcOo') $$;

-- ---------------------------------------------------------------------------
-- 1 500 clients
-- ---------------------------------------------------------------------------
INSERT INTO clients (civilite, prenom, nom, email, telephone, adresse, code_postal, ville)
SELECT
    p.civilite,
    p.prenom,
    p.nom,
    lower(sans_accent(p.prenom) || '.' || sans_accent(p.nom) || g || '@exemple.test'),
    '06 39 98 ' || lpad((g % 100)::text, 2, '0') || ' ' || lpad(((g / 100) % 100)::text, 2, '0'),
    (1 + floor(random() * 120))::int || ' ' || pick(ARRAY[
        'rue des Tilleuls', 'chemin de la Fontaine-aux-Merles', 'allée des Sept-Vents',
        'impasse du Vieux-Pressoir', 'avenue des Glycines', 'place de la Halle-aux-Grains',
        'rue du Moulin-Bleu', 'route des Coteaux-Dorés', 'boulevard des Arcades',
        'rue de la Lanterne-Verte']),
    lpad((10000 + floor(random() * 80000))::int::text, 5, '0'),
    pick(ARRAY[
        'Valbruyère', 'Saint-Ormel-des-Prés', 'Montfaucille', 'Brennac-sur-Loué',
        'Les Essarts-Fleuris', 'Castelvert', 'Rochemiel', 'Pontaubrac',
        'Villeneuve-les-Saules', 'Aubercy'])
FROM generate_series(1, 1500) AS g
CROSS JOIN LATERAL (
    SELECT
        g AS ligne,
        -- civilité cohérente avec le prénom : M. pour les prénoms masculins, Mme sinon
        CASE WHEN pr.prenom = ANY(ARRAY['Bastien', 'Corentin', 'Gaspard', 'Anatole', 'Théophile',
                                        'Firmin', 'Lazare', 'Aurèle', 'Évariste', 'Séraphin'])
             THEN 'M.' ELSE 'Mme' END AS civilite,
        pr.prenom,
        pick(ARRAY['Vasselot', 'Trémaud', 'Quillebeuf', 'Arnoult-Pélissier', 'Duvergeac',
                   'Lebrasseur', 'Montcorbier', 'Fréneau', 'Castagnol', 'Haudricourt',
                   'Pinsonnat', 'Rivelaine', 'Escoffard', 'Malbranque', 'Coudray-Vial',
                   'Ternisien', 'Ballandreau', 'Sauvignac', 'Ploquin', 'Gerbaudel']) AS nom
    FROM (SELECT g AS ligne_prenom,
                 pick(ARRAY['Élise', 'Bastien', 'Margaux', 'Corentin', 'Ninon', 'Gaspard', 'Salomé',
                            'Anatole', 'Clémence', 'Théophile', 'Maëlys', 'Firmin', 'Ondine', 'Lazare',
                            'Philippine', 'Aurèle', 'Capucine', 'Évariste', 'Héloïse', 'Séraphin']) AS prenom) AS pr
) AS p;

-- ---------------------------------------------------------------------------
-- 2 000 dossiers
-- ---------------------------------------------------------------------------
INSERT INTO dossiers (reference, type_acte, statut, client_id, notaire, montant, ouvert_le, maj_le)
SELECT
    'ND-' || to_char(o.ouvert_le, 'YYYY') || '-' || lpad(g::text, 5, '0'),
    o.type_acte,
    pick(ARRAY['ouvert', 'en_instruction', 'en_attente_pieces', 'signature_planifiee', 'clos']),
    1 + floor(random() * 1500)::int,
    pick(ARRAY['Me Aurore Valdenaire', 'Me Hippolyte Grandsire', 'Me Solène Barbedor',
               'Me Octave Lamarquise']),
    CASE WHEN o.type_acte IN ('vente', 'achat') THEN round((80000 + random() * 620000)::numeric, 2) END,
    o.ouvert_le,
    o.ouvert_le + (random() * interval '120 days')
FROM generate_series(1, 2000) AS g
CROSS JOIN LATERAL (
    SELECT
        g AS ligne,
        (date '2024-01-02' + floor(random() * 700)::int) AS ouvert_le,
        pick(ARRAY['vente', 'achat', 'succession', 'donation', 'contrat_mariage',
                   'pacs', 'bail_commercial', 'procuration']) AS type_acte
) AS o;

-- ---------------------------------------------------------------------------
-- 6 000 documents (3 en moyenne par dossier)
-- ---------------------------------------------------------------------------
INSERT INTO documents (dossier_id, nom_fichier, type_piece, taille_ko, depose_le)
SELECT
    d.dossier_id,
    d.type_piece || '_' || lpad(g::text, 5, '0') || '.pdf',
    d.type_piece,
    (40 + floor(random() * 4000))::int,
    timestamptz '2024-01-02' + random() * interval '700 days'
FROM generate_series(1, 6000) AS g
CROSS JOIN LATERAL (
    SELECT
        g AS ligne,
        1 + floor(random() * 2000)::int AS dossier_id,
        pick(ARRAY['piece_identite', 'titre_propriete', 'diagnostic_technique', 'compromis',
                   'acte_naissance', 'avis_imposition', 'releve_bancaire', 'plan_cadastral',
                   'attestation_assurance', 'livret_famille']) AS type_piece
) AS d;

-- ---------------------------------------------------------------------------
-- 3 000 rendez-vous
-- ---------------------------------------------------------------------------
INSERT INTO rendez_vous (dossier_id, debut, objet, lieu)
SELECT
    r.dossier_id,
    timestamptz '2024-01-08 09:00' + floor(random() * 700) * interval '1 day'
        + floor(random() * 9) * interval '1 hour',
    pick(ARRAY['premier rendez-vous', 'lecture du projet d''acte', 'signature',
               'remise des clés', 'point succession']),
    pick(ARRAY['étude - salle Chêne', 'étude - salle Tilleul', 'visioconférence'])
FROM generate_series(1, 3000) AS g
CROSS JOIN LATERAL (SELECT g AS ligne, 1 + floor(random() * 2000)::int AS dossier_id) AS r;

ANALYZE;
