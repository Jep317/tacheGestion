package io.github.jep317.taches

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

// Accès direct à Supabase (API REST), sans bibliothèque : connexion, lecture de la liste, ajout, changement d'état.
// L'appli ne fait qu'ajouter des éléments « à trier » et cocher ce qui est fait ; c'est Claude qui range.
object Supabase {
    // Mêmes valeurs que config.js de l'appli web. La clé est la clé publique, faite pour être dans une appli.
    const val URL_PROJET = "https://rxkcnajehfzckwfuxdqp.supabase.co"
    const val CLE = "sb_publishable_skk6r88Nu-5Ra0uSBqFi2Q_VllTV0nV"
    const val APPLI_WEB = "https://jep317.github.io/tacheGestion/"

    class ErreurApi(val code: Int, message: String) : IOException(message)

    class Item(
        val id: String,
        val texteBrut: String,
        val titre: String?,
        val details: String?,
        val type: String,
        val categorie: String?,
        val horizon: String?,
        val etat: String,
        val theme: String?,
        val projet: String?,             // affiché « Sujet »
        val groupe: String? = null,      // groupe à l'intérieur du sujet
        val echeance: String?,
        val echeanceHeure: String? = null,
        val recurrent: Boolean = false,
        val parent: String? = null,      // titre de la tâche parente (sous-tâche ou note attachée)
        val sousFaites: Int = 0,         // sous-tâches faites / total : « 2/5 »
        val sousTotal: Int = 0,
        val checkCochees: Int = 0,       // lignes de checklist cochées / total : « ☑ 2/4 »
        val checkTotal: Int = 0,
        val prioriteJour: String? = null,   // date (AAAA-MM-JJ) où Claude l'a choisie parmi les priorités du jour
        val prioriteRang: Int = 0,
        // Séquence (plan de travail) : seules les tâches « du jour » (sequenceJour) s'affichent, dans leur bloc.
        val sequenceId: String? = null,
        val sequenceRang: Int = 0,
        val sequenceJour: String? = null,
        val sequenceNom: String? = null,
        val sequenceCouleur: String? = null,
        val sequenceOrdre: Int = 0,
        val seqFaites: Int = 0,            // tâches faites de la séquence / total : « 3/12 »
        val seqTotal: Int = 0,
        val seqFaitesAujourdhui: Int = 0,
    ) {
        val libelle: String get() = titre?.takeIf { it.isNotBlank() } ?: texteBrut
    }

    private const val PREFS = "session"
    private val verrou = Any()

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun estConnecte(ctx: Context) = prefs(ctx).getString("refresh", null) != null
    fun email(ctx: Context): String? = prefs(ctx).getString("email", null)

    // ---------- HTTP ----------
    private fun requete(methode: String, chemin: String, corps: String?, jeton: String?, prefer: String? = null): String {
        val c = URL(URL_PROJET + chemin).openConnection() as HttpURLConnection
        try {
            c.requestMethod = methode
            c.connectTimeout = 15000
            c.readTimeout = 20000
            c.setRequestProperty("apikey", CLE)
            // En-tête en ASCII seulement (un accent ici faisait échouer la connexion du panneau Windows).
            c.setRequestProperty("User-Agent", "Taches-Android/1.0")
            c.setRequestProperty("Accept", "application/json")
            if (jeton != null) c.setRequestProperty("Authorization", "Bearer $jeton")
            if (prefer != null) c.setRequestProperty("Prefer", prefer)
            if (corps != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                c.outputStream.use { it.write(corps.toByteArray(Charsets.UTF_8)) }
            }
            val code = c.responseCode
            val flux = if (code in 200..299) c.inputStream else c.errorStream
            val texte = flux?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            if (code !in 200..299) throw ErreurApi(code, messageErreur(texte, code))
            return texte
        } finally {
            c.disconnect()
        }
    }

    /** Une image d'une note : « images/… » vient du stockage privé (avec le jeton), https://… directement. */
    fun image(ctx: Context, src: String): ByteArray {
        val prive = src.startsWith("images/")
        val adresse = if (prive) URL_PROJET + "/storage/v1/object/authenticated/" + src.split('/').joinToString("/") { enc(it) } else src
        val c = URL(adresse).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 15000
            c.readTimeout = 30000
            c.setRequestProperty("User-Agent", "Taches-Android/1.0")
            if (prive) { c.setRequestProperty("apikey", CLE); c.setRequestProperty("Authorization", "Bearer ${jeton(ctx)}") }
            val code = c.responseCode
            if (code !in 200..299) throw ErreurApi(code, "Image : erreur $code")
            return c.inputStream.use { it.readBytes() }
        } finally {
            c.disconnect()
        }
    }

    private fun messageErreur(texte: String, code: Int): String = try {
        val o = JSONObject(texte)
        o.optString("error_description").ifBlank { o.optString("msg") }.ifBlank { o.optString("message") }
            .ifBlank { "Erreur $code" }
    } catch (e: Exception) {
        "Erreur $code"
    }

    // ---------- connexion ----------
    /** Renvoie null si tout va bien, sinon un message à afficher. */
    fun connecter(ctx: Context, email: String, motDePasse: String): String? = try {
        val corps = JSONObject().put("email", email).put("password", motDePasse).toString()
        val rep = JSONObject(requete("POST", "/auth/v1/token?grant_type=password", corps, null))
        synchronized(verrou) { enregistrer(ctx, rep) }
        null
    } catch (e: ErreurApi) {
        val m = e.message ?: ""
        when {
            m.contains("invalid login", true) -> "E-mail ou mot de passe incorrect."
            m.contains("not confirmed", true) -> "Confirme d'abord ton adresse avec le lien reçu par e-mail."
            else -> "Erreur : $m"
        }
    } catch (e: IOException) {
        "Pas de connexion internet ?"
    }

    fun deconnecter(ctx: Context) {
        val jeton = prefs(ctx).getString("acces", null)
        if (jeton != null) try { requete("POST", "/auth/v1/logout", null, jeton) } catch (_: Exception) {}
        prefs(ctx).edit().clear().apply()
        Cache.vider(ctx)
    }

    private fun enregistrer(ctx: Context, rep: JSONObject) {
        val expireLe = if (rep.has("expires_at")) rep.getLong("expires_at") * 1000
        else System.currentTimeMillis() + rep.optLong("expires_in", 3600) * 1000
        val email = rep.optJSONObject("user")?.optString("email")
        val e = prefs(ctx).edit()
            .putString("acces", rep.getString("access_token"))
            .putString("refresh", rep.getString("refresh_token"))
            .putLong("expire", expireLe)
        if (!email.isNullOrBlank()) e.putString("email", email)
        e.commit()
    }

    /** Jeton d'accès valide, renouvelé si besoin. Lève une erreur si la session n'existe plus. */
    private fun jeton(ctx: Context): String = synchronized(verrou) {
        val p = prefs(ctx)
        val refresh = p.getString("refresh", null) ?: throw ErreurApi(401, "Pas connecté")
        val acces = p.getString("acces", null)
        if (acces != null && p.getLong("expire", 0) - 60_000 > System.currentTimeMillis()) return acces
        try {
            val corps = JSONObject().put("refresh_token", refresh).toString()
            val rep = JSONObject(requete("POST", "/auth/v1/token?grant_type=refresh_token", corps, null))
            enregistrer(ctx, rep)
            rep.getString("access_token")
        } catch (e: ErreurApi) {
            // Session révoquée ou expirée : il faudra se reconnecter dans l'appli.
            if (e.code in 400..499) p.edit().remove("refresh").remove("acces").commit()
            throw e
        }
    }

    // ---------- données ----------
    /**
     * La liste du widget en un seul appel : la fonction liste_affichage() de la base, la même que l'appli web
     * (éléments ouverts + compteurs sous-tâches / checklist / séquences, catégories, liste de courses).
     */
    fun lireListe(ctx: Context): List<Item> {
        val j = jeton(ctx)
        val c = convertir(requete("POST", "/rest/v1/rpc/liste_affichage", "{}", j))
        // Liste de courses : nombre d'articles restant à acheter, pour la ligne « 🛒 Courses » du widget.
        c.coursesRestants?.let { Cache.ecrireCourses(ctx, it) }
        // Catégories dans l'ordre choisi par Jérémie (même ordre et mêmes couleurs que l'appli PC).
        Cache.ecrireCategories(ctx, c.categories)
        val texte = c.liste.toString()
        Cache.ecrire(ctx, texte)
        return analyser(texte)
    }

    class ListeConvertie(val liste: JSONArray, val coursesRestants: Int?, val categories: List<String>)

    /**
     * Réponse de liste_affichage() -> liste gardée en cache (format lu par [analyser]) : compteurs « _sous_… »,
     * « _check_… », titre du parent, infos de séquence, et une ligne témoin « Tout est fait » par séquence finie aujourd'hui.
     */
    fun convertir(texte: String): ListeConvertie {
        val d = JSONObject(texte)
        val items = d.optJSONArray("items") ?: JSONArray()
        val seqs = d.optJSONArray("sequences") ?: JSONArray()
        val infos = HashMap<String, JSONObject>()
        for (n in 0 until seqs.length()) seqs.getJSONObject(n).let { infos[it.getString("id")] = it.put("_ordre", n) }
        val ouvertes = HashMap<String, Int>()
        val resteDuJour = HashSet<String>()
        for (n in 0 until items.length()) {
            val o = items.getJSONObject(n)
            if (o.isNull("sequence_id")) continue
            val sid = o.getString("sequence_id")
            ouvertes[sid] = (ouvertes[sid] ?: 0) + 1
            if (!o.isNull("sequence_jour")) resteDuJour += sid
        }
        fun seq(o: JSONObject, info: JSONObject, sid: String) = o
            .put("_seq_nom", info.optString("nom")).put("_seq_couleur", info.optString("couleur")).put("_seq_ordre", info.optInt("_ordre"))
            .put("_seq_faites", info.optInt("faites")).put("_seq_total", info.optInt("faites") + (ouvertes[sid] ?: 0))
            .put("_seq_auj", info.optInt("faites_auj"))
        val liste = JSONArray()
        for (n in 0 until items.length()) {
            val o = items.getJSONObject(n)
            if (o.has("categorie_nom") && !o.isNull("categorie_nom")) o.put("categorie", JSONObject().put("nom", o.getString("categorie_nom")))
            if (!o.isNull("parent_id") && o.has("parent_titre") && !o.isNull("parent_titre")) o.put("_parent", o.getString("parent_titre"))
            o.put("_sous_faites", o.optInt("sous_faites")).put("_sous_total", o.optInt("sous_total"))
            o.put("_check_cochees", o.optInt("check_cochees")).put("_check_total", o.optInt("check_total"))
            if (!o.isNull("sequence_id")) infos[o.getString("sequence_id")]?.let { seq(o, it, o.getString("sequence_id")) }
            liste.put(o)
        }
        // Séquence finie pour aujourd'hui : une ligne témoin, pour afficher « Tout est fait ».
        for ((sid, info) in infos) {
            if (info.optInt("faites_auj") == 0 || sid in resteDuJour) continue
            liste.put(seq(JSONObject().put("id", "seq:$sid").put("texte_brut", "").put("type", "sequence_fini").put("etat", "fait")
                .put("sequence_id", sid), info, sid))
        }
        val courses = d.optJSONObject("courses")?.let { if (it.has("restants")) it.optInt("restants") else null }
        val cats = d.optJSONArray("categories") ?: JSONArray()
        val noms = (0 until cats.length()).map { cats.getJSONObject(it).optString("nom") }.filter { it.isNotBlank() }
        return ListeConvertie(liste, courses, noms)
    }

    fun analyser(texte: String): List<Item> {
        val t = JSONArray(texte)
        fun JSONObject.chaine(c: String): String? = if (isNull(c)) null else optString(c).ifBlank { null }
        return (0 until t.length()).map { n ->
            val o = t.getJSONObject(n)
            Item(
                id = o.getString("id"),
                texteBrut = o.optString("texte_brut"),
                titre = o.chaine("titre"),
                details = o.chaine("details"),
                type = o.optString("type", "tache"),
                categorie = o.optJSONObject("categorie")?.chaine("nom"),
                horizon = o.chaine("horizon"),
                etat = o.optString("etat", "a_trier"),
                theme = o.chaine("theme"),
                projet = o.chaine("projet"),
                groupe = o.chaine("groupe"),
                echeance = o.chaine("echeance"),
                echeanceHeure = o.chaine("echeance_heure"),
                recurrent = o.has("recurrence") && !o.isNull("recurrence"),
                parent = o.chaine("_parent"),
                sousFaites = o.optInt("_sous_faites"),
                sousTotal = o.optInt("_sous_total"),
                checkCochees = o.optInt("_check_cochees"),
                checkTotal = o.optInt("_check_total"),
                prioriteJour = o.chaine("priorite_jour"),
                prioriteRang = o.optInt("priorite_rang", 0),
                sequenceId = o.chaine("sequence_id"),
                sequenceRang = o.optInt("sequence_rang", 0),
                sequenceJour = o.chaine("sequence_jour"),
                sequenceNom = o.chaine("_seq_nom"),
                sequenceCouleur = o.chaine("_seq_couleur"),
                sequenceOrdre = o.optInt("_seq_ordre", 0),
                seqFaites = o.optInt("_seq_faites"),
                seqTotal = o.optInt("_seq_total"),
                seqFaitesAujourdhui = o.optInt("_seq_auj"),
            )
        }
    }

    /** Ajout en vrac (« à trier »). type = "note" depuis l'onglet Notes : visible tout de suite dans « À trier » des notes. */
    fun ajouter(ctx: Context, texte: String, source: String, type: String? = null) {
        val j = jeton(ctx)
        fun ligne() = JSONObject().put("texte_brut", texte).put("source", source).apply { if (type != null) put("type", type) }
        val rep = JSONArray(requete("POST", "/rest/v1/items?select=id", ligne().toString(), j, "return=representation"))
        if (rep.length() == 0) throw ErreurApi(403, "Ajout refusé (compte non autorisé ?)")
        val id = rep.getJSONObject(0).getString("id")
        journal(j, id, "cree", null, ligne())
    }

    /** « Compléter » : comme ligneComplete de logique.js (appli web). 1re ligne = titre, la suite = texte,
     *  créé déjà rangé (une tâche dans « Maintenant ») ; Claude complète seulement ce qui manque. */
    fun ligneComplete(texte: String, type: String?, source: String, maintenant: String = java.time.Instant.now().toString()): JSONObject {
        val t = texte.trim()
        val premiere = t.lineSequence().first().trim()
        val long = premiere.length > 120
        val titre = if (long) premiere.take(117).trimEnd() + "…" else premiere
        val reste = t.lineSequence().drop(1).joinToString("\n").trim()
        val details: Any = if (long) t else reste.ifEmpty { JSONObject.NULL }
        val genre = type ?: "tache"
        return JSONObject().put("texte_brut", t).put("titre", titre).put("details", details).put("type", genre)
            .put("source", source).put("etat", "a_faire").put("trie_le", maintenant)
            .apply { if (genre == "tache" || genre == "course") put("horizon", "maintenant") }
    }

    /** Crée l'élément « complété » et rend son id, pour ouvrir aussitôt sa fiche ou son écriture. */
    fun ajouterComplet(ctx: Context, texte: String, source: String, type: String? = null): String {
        val j = jeton(ctx)
        val ligne = ligneComplete(texte, type, source)
        val rep = JSONArray(requete("POST", "/rest/v1/items?select=id", ligne.toString(), j, "return=representation"))
        if (rep.length() == 0) throw ErreurApi(403, "Ajout refusé (compte non autorisé ?)")
        val id = rep.getJSONObject(0).getString("id")
        journal(j, id, "cree", null, JSONObject(ligne.toString()).put("complete", true), "jeremie")
        return id
    }

    fun changerEtat(ctx: Context, id: String, ancienEtat: String, nouvelEtat: String, action: String? = null, par: String = "appli") {
        val j = jeton(ctx)
        val maj = JSONObject().put("etat", nouvelEtat)
            .put("fait_le", if (nouvelEtat == "fait") java.time.Instant.now().toString() else JSONObject.NULL)
        val rep = JSONArray(
            requete("PATCH", "/rest/v1/items?id=eq.${URLEncoder.encode(id, "UTF-8")}&select=id", maj.toString(), j, "return=representation")
        )
        if (rep.length() == 0) throw ErreurApi(404, "Élément introuvable")
        journal(j, id, action ?: if (nouvelEtat == "fait") "termine" else "modifie", JSONObject().put("etat", ancienEtat), maj, par)
    }

    // ---------- rappels (voir Rappels.kt) ----------
    /** Rappels à venir (et ceux de la dernière heure), avec l'élément lié s'il y en a un. */
    fun lireRappels(ctx: Context): String {
        val depuis = URLEncoder.encode(java.time.Instant.now().minusSeconds(3600).toString(), "UTF-8")
        return requete(
            "GET",
            "/rest/v1/rappels?select=id,item_id,titre,texte,quand,item:items(titre,texte_brut,etat,echeance,echeance_heure)" +
                "&quand=gte.$depuis&order=quand.asc&limit=200",
            null, jeton(ctx),
        )
    }

    /** Un rappel et l'état de son élément, juste avant de notifier (null si le rappel n'existe plus). */
    fun lireRappel(ctx: Context, id: String): JSONObject? {
        val t = JSONArray(
            requete(
                "GET",
                "/rest/v1/rappels?select=id,quand,item:items(etat)&id=eq.${URLEncoder.encode(id, "UTF-8")}",
                null, jeton(ctx),
            )
        )
        return if (t.length() == 0) null else t.getJSONObject(0)
    }

    fun ajouterRappel(ctx: Context, itemId: String, quand: java.time.Instant) {
        val j = jeton(ctx)
        val corps = JSONObject().put("item_id", itemId).put("quand", quand.toString())
        requete("POST", "/rest/v1/rappels", corps.toString(), j, "return=minimal")
        journal(j, itemId, "rappel", null, corps)
    }

    fun reporterRappel(ctx: Context, id: String, quand: java.time.Instant) {
        val corps = JSONObject().put("quand", quand.toString()).put("relatif_min", JSONObject.NULL)
        requete("PATCH", "/rest/v1/rappels?id=eq.${URLEncoder.encode(id, "UTF-8")}", corps.toString(), jeton(ctx), "return=minimal")
    }

    // ---------- liste de courses (tâche spéciale ; ses articles sont les lignes de sa checklist) ----------
    class Article(val id: String, var texte: String, var coche: Boolean, val ordre: Int = 0)

    /** Identifiant de la tâche « 🛒 Courses ». */
    fun idCourses(ctx: Context): String {
        val rep = JSONArray(requete("GET", "/rest/v1/items?select=id&special=eq.courses", null, jeton(ctx)))
        if (rep.length() == 0) throw ErreurApi(404, "Liste de courses introuvable")
        return rep.getJSONObject(0).getString("id")
    }

    fun lireArticles(ctx: Context, idCourses: String): List<Article> {
        val rep = JSONArray(requete("GET", "/rest/v1/checklist?select=id,texte,coche,ordre&item_id=eq.$idCourses&order=ordre.asc,cree_le.asc", null, jeton(ctx)))
        return (0 until rep.length()).map { rep.getJSONObject(it).let { o -> Article(o.getString("id"), o.optString("texte"), o.optBoolean("coche"), o.optInt("ordre")) } }
    }

    /** Articles déjà achetés, les plus fréquents d'abord (suggestions). */
    fun lireHistorique(ctx: Context): List<String> {
        val rep = JSONArray(requete("GET", "/rest/v1/articles_courses?select=nom&order=fois.desc,dernier.desc&limit=300", null, jeton(ctx)))
        return (0 until rep.length()).map { rep.getJSONObject(it).optString("nom") }.filter { it.isNotBlank() }
    }

    fun ajouterArticles(ctx: Context, idCourses: String, textes: List<String>, ordreDepart: Int) {
        val corps = JSONArray()
        textes.forEachIndexed { n, t -> corps.put(JSONObject().put("item_id", idCourses).put("texte", t).put("ordre", ordreDepart + n)) }
        requete("POST", "/rest/v1/checklist", corps.toString(), jeton(ctx), "return=minimal")
    }

    fun cocherArticle(ctx: Context, id: String, coche: Boolean) {
        requete("PATCH", "/rest/v1/checklist?id=eq.$id", JSONObject().put("coche", coche).toString(), jeton(ctx), "return=minimal")
    }

    /** Corrige le nom d'un article. */
    fun renommerArticle(ctx: Context, id: String, texte: String) {
        requete("PATCH", "/rest/v1/checklist?id=eq.$id", JSONObject().put("texte", texte).toString(), jeton(ctx), "return=minimal")
    }

    /** Retire un article de la liste, coché ou non. */
    fun supprimerArticle(ctx: Context, id: String) {
        requete("DELETE", "/rest/v1/checklist?id=eq.$id", null, jeton(ctx), "return=minimal")
    }

    /** Efface un article acheté (seulement s'il est toujours coché). */
    fun effacerArticle(ctx: Context, id: String) {
        requete("DELETE", "/rest/v1/checklist?id=eq.$id&coche=is.true", null, jeton(ctx), "return=minimal")
    }

    // ---------- fiche : contenu (sous-tâches, notes attachées, checklist), édition, ajouts ----------
    class Enfant(val id: String, val libelle: String, val type: String, val etat: String)
    class LigneCheck(val id: String, val texte: String, val coche: Boolean)
    class Fiche(
        val titre: String, val details: String?, val categorieId: String?, val projet: String?, val horizon: String?,
        val profondeur: Int, val enfants: List<Enfant>, val lignes: List<LigneCheck>,
    )

    private fun enc(v: String) = URLEncoder.encode(v, "UTF-8")

    fun fiche(ctx: Context, id: String): Fiche {
        val j = jeton(ctx)
        val t = JSONArray(requete("GET", "/rest/v1/items?select=titre,texte_brut,details,categorie_id,projet,horizon,parent_id&id=eq.${enc(id)}", null, j))
        if (t.length() == 0) throw ErreurApi(404, "Élément introuvable")
        val o = t.getJSONObject(0)
        fun JSONObject.ch(c: String): String? = if (isNull(c)) null else optString(c).ifBlank { null }
        // Profondeur (0 = tâche de premier niveau) : trois niveaux au plus, comme l'appli web.
        var prof = 0
        var parent = o.ch("parent_id")
        while (parent != null && prof < 3) {
            prof++
            val p = JSONArray(requete("GET", "/rest/v1/items?select=parent_id&id=eq.${enc(parent)}", null, j))
            parent = if (p.length() == 0) null else p.getJSONObject(0).ch("parent_id")
        }
        val e = JSONArray(requete(
            "GET",
            "/rest/v1/items?select=id,titre,texte_brut,type,etat&parent_id=eq.${enc(id)}&etat=in.(a_trier,a_faire,en_cours,fait)" +
                "&order=ordre.asc.nullslast,cree_le.asc",
            null, j,
        ))
        val enfants = (0 until e.length()).map { n ->
            val x = e.getJSONObject(n)
            Enfant(x.getString("id"), x.ch("titre") ?: x.optString("texte_brut"), x.optString("type"), x.optString("etat"))
        }
        val l = JSONArray(requete("GET", "/rest/v1/checklist?select=id,texte,coche&item_id=eq.${enc(id)}&order=ordre.asc,cree_le.asc", null, j))
        val lignes = (0 until l.length()).map { n ->
            val x = l.getJSONObject(n)
            LigneCheck(x.getString("id"), x.optString("texte"), x.optBoolean("coche"))
        }
        return Fiche(o.ch("titre") ?: o.optString("texte_brut"), o.ch("details"), o.ch("categorie_id"), o.ch("projet"),
            o.ch("horizon"), prof, enfants, lignes)
    }

    /** Titre et texte modifiés à la main (✏ de la fiche). */
    fun modifierTexte(ctx: Context, id: String, avant: Fiche, titre: String, details: String?) {
        val j = jeton(ctx)
        val champs = JSONObject()
        val ancien = JSONObject()
        if (titre != avant.titre) { champs.put("titre", titre); ancien.put("titre", avant.titre) }
        if ((details ?: "") != (avant.details ?: "")) { champs.put("details", details ?: JSONObject.NULL); ancien.put("details", avant.details ?: JSONObject.NULL) }
        if (champs.length() == 0) return
        requete("PATCH", "/rest/v1/items?id=eq.${enc(id)}", champs.toString(), j, "return=minimal")
        journal(j, id, "modifie", ancien, champs)
    }

    private fun creer(j: String, ligne: JSONObject) {
        val rep = JSONArray(requete("POST", "/rest/v1/items?select=id", ligne.toString(), j, "return=representation"))
        if (rep.length() == 0) throw ErreurApi(403, "Ajout refusé")
        journal(j, rep.getJSONObject(0).getString("id"), "cree", null, ligne)
    }

    fun ajouterSousTache(ctx: Context, parentId: String, parent: Fiche, texte: String) {
        if (parent.profondeur + 1 >= 3) throw ErreurApi(400, "Trois niveaux de sous-tâches au maximum.")
        val ligne = JSONObject().put("texte_brut", texte).put("titre", texte).put("type", "tache").put("etat", "a_faire")
            .put("source", "app").put("parent_id", parentId).put("horizon", parent.horizon ?: "bientot")
            .put("categorie_id", parent.categorieId ?: JSONObject.NULL).put("projet", parent.projet ?: JSONObject.NULL)
        creer(jeton(ctx), ligne)
    }

    fun attacherNote(ctx: Context, parentId: String, parent: Fiche, texte: String) {
        val premiere = texte.lineSequence().first().trim()
        val titre = if (premiere.length > 80) premiere.take(77) + "…" else premiere
        val ligne = JSONObject().put("texte_brut", texte).put("titre", titre)
            .put("details", if (texte == titre) JSONObject.NULL else texte).put("type", "note").put("etat", "a_faire")
            .put("source", "app").put("parent_id", parentId)
            .put("categorie_id", parent.categorieId ?: JSONObject.NULL).put("projet", parent.projet ?: JSONObject.NULL)
        creer(jeton(ctx), ligne)
    }

    /** Une ligne de checklist par retour à la ligne, point-virgule ou virgule (comme l'appli web). */
    fun ajouterLignes(ctx: Context, itemId: String, fiche: Fiche, texte: String) {
        val textes = texte.split(Regex("[\\n;,]+")).map { it.trim() }.filter { it.isNotEmpty() }.map { it.take(200) }
        if (textes.isEmpty()) return
        val j = jeton(ctx)
        val existants = JSONArray(requete("GET", "/rest/v1/checklist?select=ordre&item_id=eq.${enc(itemId)}", null, j))
        val depart = ((0 until existants.length()).maxOfOrNull { existants.getJSONObject(it).optInt("ordre") } ?: 0) + 1
        val corps = JSONArray()
        textes.forEachIndexed { n, t -> corps.put(JSONObject().put("item_id", itemId).put("texte", t).put("ordre", depart + n)) }
        requete("POST", "/rest/v1/checklist", corps.toString(), j, "return=minimal")
    }

    // ---------- priorités (déplacement par Jérémie, comme le glisser-déposer de l'appli web) ----------
    class Place(val horizon: String, val rang: Int, val total: Int)

    private fun voisins(j: String, horizon: String): List<Pair<String, Int?>> {
        val t = JSONArray(requete(
            "GET",
            "/rest/v1/items?select=id,ordre&horizon=eq.$horizon&etat=in.(a_faire,en_cours)&type=in.(tache,course)" +
                "&order=ordre.asc.nullslast,cree_le.asc",
            null, j,
        ))
        return (0 until t.length()).map { n ->
            val o = t.getJSONObject(n)
            o.getString("id") to (if (o.isNull("ordre")) null else o.getInt("ordre"))
        }
    }

    /** Place actuelle de la tâche dans son horizon (null si elle n'est pas encore rangée). */
    fun place(ctx: Context, id: String): Place? {
        val j = jeton(ctx)
        val moi = JSONArray(requete("GET", "/rest/v1/items?select=horizon,etat&id=eq.${URLEncoder.encode(id, "UTF-8")}", null, j))
        if (moi.length() == 0) throw ErreurApi(404, "Élément introuvable")
        val o = moi.getJSONObject(0)
        if (o.isNull("horizon") || o.optString("etat") == "a_trier") return null
        val h = o.getString("horizon")
        val v = voisins(j, h)
        val k = v.indexOfFirst { it.first == id }
        return Place(h, if (k < 0) v.size + 1 else k + 1, if (k < 0) v.size + 1 else v.size)
    }

    /**
     * Range la tâche dans [horizon] : [cible] = 0 en tête, -1 en dernier, sinon un décalage (-1 = monter d'un cran,
     * +1 = descendre) quand l'horizon ne change pas. Renumérote l'ordre de l'horizon (1 = en tête) et l'inscrit
     * au journal (« deplace », par jeremie) pour que le tri de Claude le respecte.
     */
    fun deplacer(ctx: Context, id: String, horizon: String, mode: String): Place {
        // Une seule écriture : deplacer_item() renumérote l'horizon et note « deplace » (par jeremie) au journal,
        // exactement comme le glisser-déposer de l'appli web.
        val corps = JSONObject().put("p_id", id).put("p_horizon", horizon)
            .put("p_mode", if (mode in setOf("tete", "monter", "descendre")) mode else "fin")
        val r = JSONObject(requete("POST", "/rest/v1/rpc/deplacer_item", corps.toString(), jeton(ctx)))
        return Place(r.getString("horizon"), r.getInt("rang"), r.getInt("total"))
    }

    private fun journal(jeton: String, id: String, action: String, avant: JSONObject?, apres: JSONObject, par: String = "appli") {
        val corps = JSONObject().put("item_id", id).put("action", action).put("par", par).put("apres", apres)
        if (avant != null) corps.put("avant", avant)
        try { requete("POST", "/rest/v1/journal", corps.toString(), jeton, "return=minimal") } catch (_: Exception) {}
    }
}

/** Dernière liste reçue, pour que le widget affiche quelque chose même hors ligne. */
object Cache {
    private fun p(ctx: Context) = ctx.getSharedPreferences("cache", Context.MODE_PRIVATE)
    fun ecrire(ctx: Context, json: String) =
        p(ctx).edit().putString("liste", json).putLong("le", System.currentTimeMillis()).apply()
    fun lire(ctx: Context): String? = p(ctx).getString("liste", null)
    fun date(ctx: Context): Long = p(ctx).getLong("le", 0)
    fun ecrireCourses(ctx: Context, n: Int) = p(ctx).edit().putInt("courses", n).apply()
    fun courses(ctx: Context): Int = p(ctx).getInt("courses", -1)
    fun ecrireCategories(ctx: Context, noms: List<String>) =
        p(ctx).edit().putString("categories", JSONArray(noms).toString()).apply()
    fun categories(ctx: Context): List<String> = try {
        val a = JSONArray(p(ctx).getString("categories", "[]"))
        (0 until a.length()).map { a.getString(it) }
    } catch (_: Exception) { emptyList() }
    fun vider(ctx: Context) = p(ctx).edit().clear().apply()
}
