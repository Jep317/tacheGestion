// Client « local » de la version travail : il imite la petite partie du client Supabase dont l'appli se sert
// (from().select/insert/update/delete + filtres, rpc, auth, channel), mais envoie tout au serveur local
// (dossier travail/, adresse 127.0.0.1). Les données ne quittent jamais le PC.
// À la maison, ce fichier n'est pas utilisé : commun.js choisit le vrai client Supabase.
// Toute nouvelle méthode Supabase utilisée par l'appli doit être ajoutée ici ET dans travail/requetes.mjs.

const ENTETE = { 'Content-Type': 'application/json', 'X-Taches': 'travail' };

async function appeler(base, chemin, corps) {
  try {
    const rep = await fetch(base + chemin, { method: 'POST', headers: ENTETE, body: JSON.stringify(corps) });
    const json = await rep.json().catch(() => ({ error: { message: 'Réponse illisible du serveur local' } }));
    return { data: json.data ?? null, error: json.error ?? null, status: rep.status };
  } catch (e) {
    return { data: null, error: { message: 'Serveur local injoignable : ' + (e.message || e) }, status: 0 };
  }
}

class Requete {
  constructor(base, table) {
    this.base = base;
    this.q = { table, action: 'select', colonnes: '*', filtres: [], ordre: [], limite: null, unique: null, valeurs: null, retour: null };
  }
  select(colonnes = '*') {
    if (this.q.action === 'select') this.q.colonnes = colonnes;
    else this.q.retour = colonnes; // insert(...).select('id') : colonnes renvoyées
    return this;
  }
  insert(valeurs) { this.q.action = 'insert'; this.q.valeurs = valeurs; return this; }
  update(valeurs) { this.q.action = 'update'; this.q.valeurs = valeurs; return this; }
  delete() { this.q.action = 'delete'; return this; }
  filtre(col, op, val) { this.q.filtres.push({ col, op, val }); return this; }
  eq(c, v) { return this.filtre(c, 'eq', v); }
  neq(c, v) { return this.filtre(c, 'neq', v); }
  gt(c, v) { return this.filtre(c, 'gt', v); }
  gte(c, v) { return this.filtre(c, 'gte', v); }
  lt(c, v) { return this.filtre(c, 'lt', v); }
  lte(c, v) { return this.filtre(c, 'lte', v); }
  in(c, v) { return this.filtre(c, 'in', v); }
  is(c, v) { return this.filtre(c, 'is', v); }
  not(c, op, v) {
    if (op !== 'is') throw new Error(`not(${op}) n'est pas encore géré en mode travail`);
    return this.filtre(c, 'not_is', v);
  }
  match(obj) { for (const [c, v] of Object.entries(obj)) this.eq(c, v); return this; }
  order(col, { ascending = true, nullsFirst } = {}) { this.q.ordre.push({ col, asc: ascending, nullsFirst }); return this; }
  limit(n) { this.q.limite = n; return this; }
  single() { this.q.unique = 'un'; return this; }
  maybeSingle() { this.q.unique = 'peut_etre'; return this; }
  then(ok, ko) { return appeler(this.base, '/api/requete', this.q).then(ok, ko); }
}

/** Abonnements aux changements : le serveur les annonce par un flux (EventSource) ; même forme que Supabase. */
function creerCanal(base) {
  const ecoutes = [];
  let flux = null;
  const canal = {
    on(_type, { table, event = '*' } = {}, rappel) { ecoutes.push({ table, event, rappel }); return canal; },
    subscribe() {
      if (typeof EventSource === 'undefined') return canal;
      flux = new EventSource(base + '/api/flux');
      flux.onmessage = (m) => {
        let e;
        try { e = JSON.parse(m.data); } catch { return; }
        for (const l of ecoutes) {
          if (l.table && l.table !== e.table) continue;
          if (l.event !== '*' && l.event !== e.eventType) continue;
          l.rappel({ schema: 'public', table: e.table, eventType: e.eventType, new: e.new || {}, old: e.old || {} });
        }
      };
      return canal;
    },
    fermer() { flux?.close(); },
  };
  return canal;
}

const SESSION = { user: { id: '00000000-0000-0000-0000-000000000001', email: 'travail@local' }, access_token: 'local' };

export function creerClientLocal(base = '') {
  return {
    local: true,
    from: (table) => new Requete(base, table),
    rpc: (nom, args = {}) => appeler(base, '/api/rpc', { nom, args }),
    // Pas de compte en mode travail : le PC est la seule « personne ».
    auth: {
      getSession: async () => ({ data: { session: SESSION }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: async () => ({ data: { session: SESSION }, error: null }),
      signUp: async () => ({ data: null, error: { message: 'Pas de compte en mode travail' } }),
      signOut: async () => ({ error: null }),
    },
    channel: () => creerCanal(base),
    removeChannel: (c) => c?.fermer?.(),
    // Images collées dans les notes : pas encore en mode travail (à faire : dossier local).
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: { message: 'Les images ne sont pas encore disponibles en mode travail' } }),
        createSignedUrls: async () => ({ data: [], error: null }),
      }),
    },
  };
}
