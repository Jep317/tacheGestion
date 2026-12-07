package io.github.jep317.taches

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.SpannableString
import android.text.style.StyleSpan
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.TypefaceSpan
import android.graphics.Typeface
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Widget de l'écran d'accueil : la liste (À trier, Maintenant, Bientôt, Plus tard, Un jour, repliables), et les boutons Ajouter, Dicter, Actualiser.
class WidgetTaches : AppWidgetProvider() {

    override fun onUpdate(ctx: Context, gestionnaire: AppWidgetManager, ids: IntArray) {
        for (id in ids) gestionnaire.updateAppWidget(id, vues(ctx, id))
        gestionnaire.notifyAppWidgetViewDataChanged(ids, R.id.liste)
    }

    override fun onReceive(ctx: Context, intent: Intent) {
        when (intent.action) {
            ACTUALISER -> actualiser(ctx)
            HORS_LIGNE -> {
                val depuis = ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).getString("hors_ligne", null)
                android.widget.Toast.makeText(
                    ctx,
                    (depuis?.let { "Hors ligne · liste du $it" } ?: "Hors ligne") + ". Nouvel essai…",
                    android.widget.Toast.LENGTH_SHORT,
                ).show()
                actualiser(ctx)
            }
            ONGLET -> {
                val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                if (id != AppWidgetManager.INVALID_APPWIDGET_ID) {
                    choisirOnglet(ctx, id, intent.getStringExtra("onglet") ?: TACHES)
                    val g = AppWidgetManager.getInstance(ctx)
                    g.updateAppWidget(id, vues(ctx, id))
                    redessinerSansReseau(ctx, id)
                }
            }
            else -> super.onReceive(ctx, intent)
        }
    }

    override fun onDeleted(ctx: Context, ids: IntArray) {
        val e = ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).edit()
        for (id in ids) e.remove("onglet_$id").remove("cat_$id").remove("proj_$id").remove("ouverts_$id")
        e.apply()
    }

    companion object {
        const val ACTUALISER = "io.github.jep317.taches.ACTUALISER"
        const val ONGLET = "io.github.jep317.taches.ONGLET"
        const val HORS_LIGNE = "io.github.jep317.taches.HORS_LIGNE"
        const val TACHES = "taches"
        const val NOTES = "notes"

        /** Onglet affiché par un widget posé : « taches » ou « notes ». */
        fun onglet(ctx: Context, id: Int): String =
            ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).getString("onglet_$id", TACHES) ?: TACHES

        /**
         * Rubriques basculées dans un widget. Sujets et groupes de notes : présents = dépliés (repliés par défaut).
         * Rubriques de tâches (« t:… ») : présentes = l'inverse de leur état par défaut.
         */
        fun sectionsOuvertes(ctx: Context, id: Int): Set<String> =
            ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).getStringSet("ouverts_$id", emptySet()) ?: emptySet()

        fun basculerSection(ctx: Context, id: Int, cle: String) {
            val p = ctx.getSharedPreferences("widget", Context.MODE_PRIVATE)
            val s = (p.getStringSet("ouverts_$id", emptySet()) ?: emptySet()).toMutableSet()
            if (!s.remove(cle)) s += cle
            p.edit().putStringSet("ouverts_$id", s).commit()
            redessinerSansReseau(ctx, id)
        }

        /** Widgets à redessiner avec la liste déjà chargée (replier une rubrique, changer d'onglet ou de filtre) :
         *  pas d'aller-retour réseau, donc la réponse est immédiate. */
        val sansReseau: MutableSet<Int> = java.util.Collections.synchronizedSet(mutableSetOf())

        fun redessinerSansReseau(ctx: Context, id: Int) {
            sansReseau += id
            AppWidgetManager.getInstance(ctx).notifyAppWidgetViewDataChanged(intArrayOf(id), R.id.liste)
        }

        /** Filtre d'un widget : catégorie (nom, ou "" = sans catégorie) et projet ; null = pas de filtre. */
        fun filtreCategorie(ctx: Context, id: Int): String? =
            ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).getString("cat_$id", null)
        fun filtreProjet(ctx: Context, id: Int): String? =
            ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).getString("proj_$id", null)
        fun choisirFiltre(ctx: Context, id: Int, categorie: String?, projet: String?) {
            val e = ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).edit()
            if (categorie == null) e.remove("cat_$id") else e.putString("cat_$id", categorie)
            if (projet == null) e.remove("proj_$id") else e.putString("proj_$id", projet)
            e.commit()
            AppWidgetManager.getInstance(ctx).updateAppWidget(id, vues(ctx, id))
            redessinerSansReseau(ctx, id)
        }

        private fun choisirOnglet(ctx: Context, id: Int, onglet: String) =
            ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).edit().putString("onglet_$id", onglet).commit()

        private fun versOnglet(ctx: Context, id: Int, onglet: String): PendingIntent {
            val i = Intent(ctx, WidgetTaches::class.java).setAction(ONGLET)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .putExtra("onglet", onglet)
            i.data = Uri.parse("taches://onglet/$id/$onglet") // un PendingIntent distinct par widget et par onglet
            return PendingIntent.getBroadcast(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun ids(ctx: Context): IntArray =
            AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, WidgetTaches::class.java))

        /** Redessine les widgets et recharge la liste depuis Supabase. */
        fun actualiser(ctx: Context) {
            Rappels.programmerSynchro(ctx) // les rappels se resynchronisent en même temps que la liste
            val g = AppWidgetManager.getInstance(ctx)
            val ids = ids(ctx)
            if (ids.isEmpty()) return
            for (id in ids) g.updateAppWidget(id, vues(ctx, id))
            g.notifyAppWidgetViewDataChanged(ids, R.id.liste)
        }

        /**
         * Hors ligne : null = en ligne (icône masquée), sinon l'heure de la liste gardée en mémoire ("" si aucune).
         * Retenu pour que l'icône reste affichée quand le widget est redessiné.
         */
        fun indiquerHorsLigne(ctx: Context, depuis: String?) {
            val p = ctx.getSharedPreferences("widget", Context.MODE_PRIVATE)
            if (depuis == null) p.edit().remove("hors_ligne").commit() else p.edit().putString("hors_ligne", depuis).commit()
            val g = AppWidgetManager.getInstance(ctx)
            for (id in ids(ctx)) {
                val v = RemoteViews(ctx.packageName, R.layout.widget)
                appliquerHorsLigne(v, depuis)
                g.partiallyUpdateAppWidget(id, v)
            }
        }

        private fun appliquerHorsLigne(v: RemoteViews, depuis: String?) {
            v.setViewVisibility(R.id.etat, if (depuis == null) View.GONE else View.VISIBLE)
            v.setContentDescription(R.id.etat, if (depuis.isNullOrEmpty()) "Hors ligne" else "Hors ligne, liste du $depuis")
        }

        private fun activite(ctx: Context, code: Int, intent: Intent, modifiable: Boolean = false): PendingIntent =
            PendingIntent.getActivity(
                ctx, code, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or (if (modifiable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE),
            )

        fun vues(ctx: Context, id: Int): RemoteViews {
            val v = RemoteViews(ctx.packageName, R.layout.widget)

            // Liste, fournie par ServiceListe ; l'URI distingue chaque widget posé.
            val service = Intent(ctx, ServiceListe::class.java)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            service.data = Uri.parse(service.toUri(Intent.URI_INTENT_SCHEME))
            @Suppress("DEPRECATION")
            v.setRemoteAdapter(R.id.liste, service)
            v.setEmptyView(R.id.liste, R.id.vide)

            // Toucher une ligne : détail de la tâche (ou l'appli complète pour les lignes de résumé).
            v.setPendingIntentTemplate(R.id.liste, activite(ctx, 10, Intent(ctx, RouteurActivity::class.java), modifiable = true))

            val notes = onglet(ctx, id) == NOTES
            val actif = ctx.getColor(R.color.texte)
            val inactif = ctx.getColor(R.color.discret)
            v.setTextColor(R.id.onglet_taches, if (notes) inactif else actif)
            v.setTextColor(R.id.onglet_notes, if (notes) actif else inactif)
            v.setOnClickPendingIntent(R.id.onglet_taches, versOnglet(ctx, id, TACHES))
            v.setOnClickPendingIntent(R.id.onglet_notes, versOnglet(ctx, id, NOTES))

            val cat = filtreCategorie(ctx, id)
            val proj = filtreProjet(ctx, id)
            // Deux pastilles comme sur PC : remplies quand un filtre est actif, ✕ pour tout revoir.
            fun pastille(vue: Int, actif: Boolean, texte: String) {
                v.setTextViewText(vue, "$texte ▾")
                v.setInt(vue, "setBackgroundResource", if (actif) R.drawable.fond_filtre_actif else R.drawable.fond_filtre)
                v.setTextColor(vue, ctx.getColor(if (actif) R.color.accent_texte else R.color.texte))
            }
            pastille(R.id.filtre_cat, cat != null, when (cat) { null -> "Catégorie"; "" -> "Sans catégorie"; else -> cat })
            pastille(R.id.filtre_sujet, proj != null, when (proj) { null -> "Sujet"; "" -> "Sans sujet"; else -> proj })
            v.setViewVisibility(R.id.filtre_effacer, if (cat != null || proj != null) View.VISIBLE else View.GONE)
            val filtre = Intent(ctx, FiltreActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            filtre.data = Uri.parse("taches://filtre/$id")
            v.setOnClickPendingIntent(R.id.filtre_cat, activite(ctx, 0, filtre))
            v.setOnClickPendingIntent(R.id.filtre_sujet, activite(ctx, 0, filtre))
            val effacer = Intent(ctx, FiltreActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .putExtra(FiltreActivity.EFFACER, true)
            effacer.data = Uri.parse("taches://filtre/$id/effacer")
            v.setOnClickPendingIntent(R.id.filtre_effacer, activite(ctx, 7, effacer))
            v.setOnClickPendingIntent(R.id.vide, activite(ctx, 2, Intent(ctx, MainActivity::class.java)))
            // Sur l'onglet Notes, ce qu'on ajoute est une note (affichée tout de suite dans « À trier » des notes).
            // Une adresse par widget et par onglet, pour que chaque widget garde son propre bouton.
            val surNotes = onglet(ctx, id) == NOTES
            fun ajout(vocal: Boolean) = Intent(ctx, AjoutActivity::class.java).apply {
                data = Uri.parse("taches://ajout/$id/" + (if (surNotes) "note" else "vrac") + (if (vocal) "/vocal" else ""))
                if (vocal) putExtra(AjoutActivity.VOCAL, true)
                if (surNotes) putExtra(AjoutActivity.TYPE, "note")
            }
            v.setOnClickPendingIntent(R.id.btn_ajouter, activite(ctx, 3, ajout(false)))
            v.setOnClickPendingIntent(R.id.btn_dicter, activite(ctx, 4, ajout(true)))
            v.setOnClickPendingIntent(R.id.btn_courses, activite(ctx, 6, Intent(ctx, CoursesActivity::class.java)))
            // Carte en grand (essai) : la page carte.html du site, ouverte sur les notes ou sur la frise des tâches
            // selon l'onglet du widget.
            val carte = Intent(Intent.ACTION_VIEW, Uri.parse(Supabase.APPLI_WEB + "carte.html?mode=" + (if (surNotes) "notes" else "taches")))
            v.setOnClickPendingIntent(R.id.btn_carte, activite(ctx, 11, carte))
            val actu = Intent(ctx, WidgetTaches::class.java).setAction(ACTUALISER)
            v.setOnClickPendingIntent(
                R.id.btn_actualiser,
                PendingIntent.getBroadcast(ctx, 5, actu, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE),
            )
            val horsLigne = Intent(ctx, WidgetTaches::class.java).setAction(HORS_LIGNE)
            v.setOnClickPendingIntent(
                R.id.etat,
                PendingIntent.getBroadcast(ctx, 7, horsLigne, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE),
            )
            appliquerHorsLigne(v, ctx.getSharedPreferences("widget", Context.MODE_PRIVATE).getString("hors_ligne", null))
            return v
        }
    }
}

class ServiceListe : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
        Fabrique(applicationContext, intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID))
}

/** Construit les lignes de la liste du widget. Appelée sur un fil de fond : le réseau y est permis. */
class Fabrique(private val ctx: Context, private val widgetId: Int) : RemoteViewsService.RemoteViewsFactory {

    companion object {
        const val TYPES_DE_LIGNES = 8
    }

    private sealed class Ligne {
        /** [cle] non nulle : en-tête repliable (rubrique de tâches, sujet ou groupe de notes), [ouvert] = déplié. */
        class Entete(val nom: String, val compte: Int, val cle: String? = null, val ouvert: Boolean = true, val groupe: Boolean = false) : Ligne()
        class Tache(val item: Supabase.Item) : Ligne()
        class Info(val texte: String) : Ligne()
        class Courses(val restants: Int) : Ligne()
        class Sequence(val id: String, val nom: String, val couleur: Int, val prog: String) : Ligne()
        class SeqTache(val item: Supabase.Item, val couleur: Int) : Ligne()
    }

    private var lignes: List<Ligne> = emptyList()
    /** Dernière liste lue : sert à redessiner tout de suite quand on replie une rubrique. */
    private var derniers: List<Supabase.Item>? = null

    override fun onCreate() {}
    override fun onDestroy() {}
    override fun getCount() = lignes.size
    /**
     * Nombre de mises en page différentes des lignes (ligne_tache, ligne_note, ligne_info, ligne_entete, ligne_sujet,
     * ligne_groupe, ligne_aujourdhui), plus une de marge. S'il est trop petit, Android n'affiche jamais les lignes
     * en trop : elles restent bloquées sur « Chargement… ». À augmenter à chaque nouvelle mise en page (testé).
     */
    override fun getViewTypeCount() = TYPES_DE_LIGNES
    override fun getItemId(position: Int) = position.toLong()
    override fun hasStableIds() = false
    override fun getLoadingView(): RemoteViews? = null

    override fun onDataSetChanged() {
        if (!Supabase.estConnecte(ctx)) {
            lignes = listOf(Ligne.Info("Ouvre l'appli Tâches pour te connecter."))
            WidgetTaches.indiquerHorsLigne(ctx, null)
            return
        }
        val heure = SimpleDateFormat("HH:mm", Locale.FRANCE)
        val local = WidgetTaches.sansReseau.remove(widgetId)
        val enMemoire = if (local) derniers ?: Cache.lire(ctx)?.let { runCatching { Supabase.analyser(it) }.getOrNull() } else null
        val items = enMemoire ?: try {
            val l = Supabase.lireListe(ctx)
            WidgetTaches.indiquerHorsLigne(ctx, null)
            l
        } catch (e: Exception) {
            val cache = Cache.lire(ctx)
            if (!Supabase.estConnecte(ctx)) {
                lignes = listOf(Ligne.Info("Session expirée : ouvre l'appli Tâches pour te reconnecter."))
                WidgetTaches.indiquerHorsLigne(ctx, null)
                return
            }
            WidgetTaches.indiquerHorsLigne(ctx, if (cache != null) heure.format(Date(Cache.date(ctx))) else "")
            if (cache == null) {
                lignes = listOf(Ligne.Info("Liste indisponible pour l'instant. Touche ↻ pour réessayer."))
                return
            }
            Supabase.analyser(cache)
        }
        derniers = items
        // Filtre catégorie / projet du widget, comme les pastilles de l'appli web.
        val cat = WidgetTaches.filtreCategorie(ctx, widgetId)
        val proj = WidgetTaches.filtreProjet(ctx, widgetId)
        val filtres = items.filter { i ->
            (cat == null || (if (cat.isEmpty()) i.categorie == null && i.etat != "a_trier" else i.categorie == cat)) &&
                (proj == null || (if (proj.isEmpty()) i.projet.isNullOrBlank() else i.projet == proj))
        }
        lignes = if (WidgetTaches.onglet(ctx, widgetId) == WidgetTaches.NOTES) construireNotes(filtres) else construire(filtres)
        if (lignes.isEmpty() || (cat != null || proj != null) && filtres.isEmpty()) {
            lignes = listOf(Ligne.Info("Rien avec ce filtre. Touche ✕ en haut pour tout voir."))
        }
    }

    /** Onglet Notes : notes et idées rangées par sujet et groupe, repliés par défaut (toucher pour déplier). */
    private fun construireNotes(items: List<Supabase.Item>): List<Ligne> {
        val toutes = items.filter { it.type == "note" || it.type == "idee" }
        val aTrier = toutes.filter { it.etat == "a_trier" }
        val notes = toutes.filter { it.etat != "a_trier" }
        if (toutes.isEmpty()) return listOf(Ligne.Info("Pas encore de notes. Touche ＋ ou 🎤 ici : la note s'affiche tout de suite, Claude la rangera ensuite."))
        val ouverts = WidgetTaches.sectionsOuvertes(ctx, widgetId)
        val res = mutableListOf<Ligne>()
        // Notes pas encore rangées par Claude : en tête, dépliées par défaut (toucher le titre pour replier).
        if (aTrier.isNotEmpty()) {
            val ouvert = "n:a_trier" !in ouverts
            res += Ligne.Entete("À trier", aTrier.size, "n:a_trier", ouvert)
            if (ouvert) aTrier.forEach { res += Ligne.Tache(it) }
        }
        val groupes = notes.groupBy { it.projet?.takeIf { p -> p.isNotBlank() } }
        val noms = groupes.keys.filterNotNull().sortedBy { it.lowercase(Locale.FRANCE) }
        for (nom in noms) {
            // Sujet, puis ses groupes (sujet › groupe › notes) ; les notes sans groupe d'abord.
            val g = groupes.getValue(nom)
            val cle = "s:" + nom.lowercase(Locale.FRANCE)
            val ouvert = cle in ouverts
            res += Ligne.Entete(nom, g.size, cle, ouvert)
            if (!ouvert) continue
            val parGroupe = g.groupBy { it.groupe?.trim()?.takeIf { x -> x.isNotEmpty() } }
            parGroupe[null]?.forEach { res += Ligne.Tache(it) }
            parGroupe.keys.filterNotNull().sortedBy { it.lowercase(Locale.FRANCE) }.forEach { gr ->
                val cleG = cle + ">" + gr.lowercase(Locale.FRANCE)
                val ouvertG = cleG in ouverts
                res += Ligne.Entete(gr, parGroupe.getValue(gr).size, cleG, ouvertG, groupe = true)
                if (ouvertG) parGroupe.getValue(gr).forEach { res += Ligne.Tache(it) }
            }
        }
        groupes[null]?.let { g ->
            if (noms.isEmpty() && aTrier.isEmpty()) {
                res += Ligne.Entete("Notes et idées", g.size)
                g.forEach { res += Ligne.Tache(it) }
            } else {
                val ouvert = "s:~" in ouverts
                res += Ligne.Entete("Sans sujet", g.size, "s:~", ouvert)
                if (ouvert) g.forEach { res += Ligne.Tache(it) }
            }
        }
        return res
    }

    private fun construire(items: List<Supabase.Item>): List<Ligne> {
        val res = mutableListOf<Ligne>()
        val listes = setOf("tache", "course")
        Cache.courses(ctx).let { if (it >= 0) res += Ligne.Courses(it) }
        // Résumé du matin : les priorités choisies par Claude pour aujourd'hui (heure de Paris).
        val jour = java.time.LocalDate.now(java.time.ZoneId.of("Europe/Paris")).toString()
        val prio = items.filter { it.prioriteJour == jour && (it.etat == "a_faire" || it.etat == "en_cours") }
            .sortedBy { it.prioriteRang }
        // Chaque rubrique se replie d'un toucher sur son titre ; l'état est mémorisé par widget.
        // Aujourd'hui, À trier, Maintenant et Bientôt sont dépliées par défaut, Plus tard et Un jour repliées.
        val bascules = WidgetTaches.sectionsOuvertes(ctx, widgetId)
        fun rubrique(cle: String, nom: String, liste: List<Supabase.Item>, ouverteParDefaut: Boolean, videAussi: Boolean) {
            if (liste.isEmpty() && !videAussi) return
            val k = "t:$cle"
            val ouvert = ouverteParDefaut != (k in bascules)
            res += Ligne.Entete(nom, liste.size, k, ouvert)
            if (!ouvert) return
            if (liste.isEmpty()) res += Ligne.Info("Rien ici.")
            liste.forEach { res += Ligne.Tache(it) }
        }
        rubrique("aujourdhui", "Aujourd'hui", prio, true, false)
        // Séquences : un bloc par plan de travail, avec ses tâches du jour (le réglage s'ouvre dans la Carte).
        val seqs = items.filter { it.sequenceId != null && it.sequenceNom != null && (it.sequenceJour != null || it.type == "sequence_fini") }
            .groupBy { it.sequenceId!! }.values.sortedBy { it.first().sequenceOrdre }
        for (g in seqs) {
            val premiere = g.first()
            val couleur = try { android.graphics.Color.parseColor(premiere.sequenceCouleur) } catch (_: Exception) { 0xFF3B7A6B.toInt() }
            val duJour = g.filter { it.type != "sequence_fini" && (it.etat == "a_faire" || it.etat == "en_cours") }.sortedBy { it.sequenceRang }
            res += Ligne.Sequence(premiere.sequenceId!!, premiere.sequenceNom!!, couleur,
                "${premiere.seqFaites}/${premiere.seqTotal} · ${duJour.size + premiere.seqFaitesAujourdhui} auj.")
            if (duJour.isEmpty()) res += Ligne.Info("✓ Tout est fait pour aujourd'hui.")
            duJour.forEach { res += Ligne.SeqTache(it, couleur) }
        }
        rubrique("a_trier", "À trier", items.filter { it.etat == "a_trier" }, true, false)
        fun horizon(cle: String) = items.filter { it.etat != "a_trier" && it.horizon == cle && it.type in listes }
        rubrique("maintenant", "Maintenant", horizon("maintenant"), true, true)
        rubrique("bientot", "Bientôt", horizon("bientot"), true, true)
        rubrique("plus_tard", "Plus tard", horizon("plus_tard"), false, false)
        rubrique("un_jour", "Un jour", horizon("un_jour"), false, false)
        return res
    }

    override fun getViewAt(position: Int): RemoteViews {
        val l = lignes.getOrNull(position) ?: return RemoteViews(ctx.packageName, R.layout.ligne_info)
        return when (l) {
            is Ligne.Entete -> RemoteViews(ctx.packageName, when {
                l.groupe -> R.layout.ligne_groupe
                l.cle == "t:aujourdhui" -> R.layout.ligne_aujourdhui // grand titre serif sur fond papier
                l.cle?.startsWith("s:") == true || l.cle == null && l.nom == "Notes et idées" -> R.layout.ligne_sujet // sujet de notes : titre en serif
                else -> R.layout.ligne_entete
            }).apply {
                setTextViewText(R.id.nom, if (l.cle == null) l.nom else (if (l.ouvert) "▾ " else "▸ ") + l.nom)
                setTextViewText(R.id.compte, l.compte.toString())
                if (l.cle != null) {
                    setOnClickFillInIntent(
                        R.id.entete,
                        Intent().putExtra("basculer", l.cle).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId),
                    )
                }
            }
            is Ligne.Info -> RemoteViews(ctx.packageName, R.layout.ligne_info).apply {
                setTextViewText(R.id.texte, l.texte)
                setOnClickFillInIntent(R.id.texte, Intent())
            }
            is Ligne.Courses -> RemoteViews(ctx.packageName, R.layout.ligne_tache).apply {
                setTextViewText(R.id.titre, "🛒 Courses")
                setTextViewText(R.id.meta, when (l.restants) { 0 -> "Liste vide · toucher pour ajouter"; 1 -> "1 article"; else -> "${l.restants} articles" })
                setViewVisibility(R.id.meta, View.VISIBLE)
                setOnClickFillInIntent(R.id.ligne, Intent().putExtra("courses", true))
            }
            is Ligne.Sequence -> RemoteViews(ctx.packageName, R.layout.ligne_sujet).apply {
                val t = SpannableString("▍Séquence · " + l.nom)
                t.setSpan(ForegroundColorSpan(l.couleur), 0, t.length, 0)
                t.setSpan(StyleSpan(Typeface.ITALIC), 1, t.length, 0)
                t.setSpan(RelativeSizeSpan(0.85f), 0, t.length, 0)
                setTextViewText(R.id.nom, t)
                setTextViewText(R.id.compte, l.prog)
                setOnClickFillInIntent(R.id.entete, Intent().putExtra("url", Supabase.APPLI_WEB + "carte.html?mode=taches&sequence=" + l.id))
            }
            is Ligne.SeqTache -> RemoteViews(ctx.packageName, R.layout.ligne_tache).apply {
                val i = l.item
                val t = SpannableString("▍ " + i.libelle)
                t.setSpan(ForegroundColorSpan(l.couleur), 0, 1, 0)
                t.setSpan(TypefaceSpan("serif"), 2, t.length, 0)
                setTextViewText(R.id.titre, t)
                val meta = Details.meta(i)
                setTextViewText(R.id.meta, meta)
                setViewVisibility(R.id.meta, if (meta.isEmpty()) View.GONE else View.VISIBLE)
                setOnClickFillInIntent(R.id.ligne, Details.intention(i))
                setTextViewText(R.id.rond, "○")
                setOnClickFillInIntent(R.id.rond, Details.intention(i).putExtra("action", "terminer"))
            }
            is Ligne.Tache -> if (l.item.type == "note" || l.item.type == "idee") vueNote(l.item) else RemoteViews(ctx.packageName, R.layout.ligne_tache).apply {
                val i = l.item
                if (i.titre == null) {
                    val s = SpannableString(i.libelle)
                    s.setSpan(StyleSpan(Typeface.ITALIC), 0, s.length, 0)
                    setTextViewText(R.id.titre, s)
                } else {
                    setTextViewText(R.id.titre, i.libelle)
                }
                val meta = Details.meta(i)
                setTextViewText(R.id.meta, meta)
                setViewVisibility(R.id.meta, if (meta.isEmpty()) View.GONE else View.VISIBLE)
                setOnClickFillInIntent(R.id.ligne, Details.intention(i))
                setTextViewText(R.id.rond, "○")
                // Toucher le rond : terminer, après confirmation.
                setOnClickFillInIntent(R.id.rond, Details.intention(i).putExtra("action", "terminer"))
            }
        }
    }

    /** Une note comme un article : titre en serif, deux lignes d'aperçu, catégorie et temps de lecture. */
    private fun vueNote(i: Supabase.Item) = RemoteViews(ctx.packageName, R.layout.ligne_note).apply {
        // Note pas encore triée : pas de titre, on montre le début du texte puis la suite en extrait.
        val brut = i.etat == "a_trier" && i.titre.isNullOrBlank()
        val premiere = i.texteBrut.lineSequence().first().trim()
        val titre = if (brut && premiere.length > 80) premiere.take(77).trimEnd() + "…" else if (brut) premiere else i.libelle
        setTextViewText(R.id.titre, titre)
        val apercu = (if (brut) i.texteBrut.trim().takeIf { it != titre } else Article.texteSimple(i.details).takeIf { it.isNotEmpty() && it != i.libelle })
        setTextViewText(R.id.extrait, apercu ?: "")
        setViewVisibility(R.id.extrait, if (apercu == null) View.GONE else View.VISIBLE)
        val m = mutableListOf<String>()
        i.categorie?.let { m += it }
        if (i.type == "idee") m += "Idée"
        if (apercu != null) m += "${Article.tempsDeLecture(if (brut) i.texteBrut else i.details)} min de lecture"
        setTextViewText(R.id.meta, m.joinToString(" · "))
        setViewVisibility(R.id.meta, if (m.isEmpty()) View.GONE else View.VISIBLE)
        setOnClickFillInIntent(R.id.ligne, Details.intention(i))
    }
}

/**
 * Point d'entrée des lignes du widget (activité invisible) : déplier/replier une rubrique ou un sujet de notes sur place,
 * confirmer « terminer », ou ouvrir la fiche.
 */
class RouteurActivity : android.app.Activity() {
    override fun onCreate(etat: android.os.Bundle?) {
        super.onCreate(etat)
        val cle = intent.getStringExtra("basculer")
        val widget = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val url = intent.getStringExtra("url")
        when {
            url != null -> startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            cle != null && widget != AppWidgetManager.INVALID_APPWIDGET_ID -> WidgetTaches.basculerSection(this, widget, cle)
            intent.getStringExtra("action") == "terminer" && intent.getStringExtra("id") != null ->
                startActivity(Intent(this, ConfirmerActivity::class.java).putExtras(intent))
            else -> startActivity(Intent(this, DetailActivity::class.java).putExtras(intent))
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
