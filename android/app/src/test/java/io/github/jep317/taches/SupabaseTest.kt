package io.github.jep317.taches

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Lecture de la liste gardée en cache (Supabase.analyser) : champs vides, compteurs, séquences. */
class SupabaseTest {
    @Test
    fun analyseUneListe() {
        val json = """[
          {"id":"1","texte_brut":"acheter du pain","titre":null,"details":"","type":"tache","categorie":{"nom":"Maison"},
           "horizon":"maintenant","etat":"a_faire","projet":"  ","echeance":"2026-12-07","echeance_heure":"09:00:00",
           "recurrence":{"freq":"semaine"},"_parent":"Courses","_sous_faites":1,"_sous_total":3,"_check_cochees":2,"_check_total":4,
           "priorite_jour":"2026-12-05","priorite_rang":2},
          {"id":"2","texte_brut":"brut","titre":"Titre propre","type":"note","etat":"a_trier","recurrence":null,
           "sequence_id":"s1","sequence_rang":4,"sequence_jour":"2026-12-05","_seq_nom":"Rangement","_seq_faites":3,"_seq_total":10,"_seq_auj":1}
        ]"""
        val l = Supabase.analyser(json)
        assertEquals(2, l.size)
        val a = l[0]
        assertEquals("acheter du pain", a.libelle)          // sans titre : le texte brut
        assertNull(a.details)                                // chaîne vide -> null
        assertNull(a.projet)                                 // espaces -> null
        assertEquals("Maison", a.categorie)
        assertTrue(a.recurrent)
        assertEquals("Courses", a.parent)
        assertEquals(3, a.sousTotal); assertEquals(1, a.sousFaites)
        assertEquals(4, a.checkTotal); assertEquals(2, a.checkCochees)
        assertEquals("2026-12-05", a.prioriteJour); assertEquals(2, a.prioriteRang)
        val b = l[1]
        assertEquals("Titre propre", b.libelle)
        assertFalse(b.recurrent)                             // recurrence null
        assertNull(b.categorie); assertNull(b.horizon)
        assertEquals("s1", b.sequenceId); assertEquals(4, b.sequenceRang); assertEquals("Rangement", b.sequenceNom)
        assertEquals(10, b.seqTotal); assertEquals(1, b.seqFaitesAujourdhui)
    }

    @Test
    fun valeursParDefaut() {
        val i = Supabase.analyser("""[{"id":"x"}]""").single()
        assertEquals("tache", i.type)
        assertEquals("a_trier", i.etat)
        assertEquals(0, i.sousTotal)
        assertEquals("", i.libelle)
    }

    @Test
    fun listeVide() = assertEquals(0, Supabase.analyser("[]").size)

    @Test
    fun convertitLaReponseDeLaBase() {
        // Forme renvoyée par liste_affichage() (supabase/14_liste_affichage.sql).
        val rep = """{"jour":"2026-12-06",
          "items":[
            {"id":"a","texte_brut":"a","titre":"Tâche A","type":"tache","etat":"a_faire","parent_id":null,"categorie_nom":"Maison",
             "sous_faites":1,"sous_total":3,"check_cochees":0,"check_total":2,"sequence_id":null,"sequence_jour":null},
            {"id":"b","texte_brut":"b","type":"tache","etat":"a_faire","parent_id":"a","parent_titre":"Tâche A","categorie_nom":null,
             "sous_faites":0,"sous_total":0,"check_cochees":0,"check_total":0,"sequence_id":"s1","sequence_jour":null}],
          "courses":{"id":"c","restants":4},
          "categories":[{"id":"k1","nom":"Maison","ordre":1},{"id":"k2","nom":"Travail","ordre":2}],
          "checklist":[], "hors_liste":[],
          "sequences":[{"id":"s1","nom":"Rangement","couleur":"#3b7a6b","faites":2,"faites_auj":1},
                       {"id":"s2","nom":"Finie","couleur":"#2f6db5","faites":5,"faites_auj":2},
                       {"id":"s3","nom":"Rien","couleur":"#6b6b6b","faites":0,"faites_auj":0}]}"""
        val c = Supabase.convertir(rep)
        assertEquals(4, c.coursesRestants)
        assertEquals(listOf("Maison", "Travail"), c.categories)
        val l = Supabase.analyser(c.liste.toString())
        val a = l.first { it.id == "a" }
        assertEquals("Maison", a.categorie)
        assertEquals(3, a.sousTotal); assertEquals(1, a.sousFaites); assertEquals(2, a.checkTotal)
        val b = l.first { it.id == "b" }
        assertEquals("Tâche A", b.parent)
        assertEquals("Rangement", b.sequenceNom); assertEquals(3, b.seqTotal); assertEquals(2, b.seqFaites); assertEquals(1, b.seqFaitesAujourdhui)
        // s1 a encore une tâche ouverte mais pas « du jour » ; s2 est finie aujourd'hui ; s3 n'a rien fait aujourd'hui.
        val temoins = l.filter { it.type == "sequence_fini" }.map { it.sequenceNom }.toSet()
        assertEquals(setOf("Rangement", "Finie"), temoins)
        assertEquals(5, l.first { it.sequenceNom == "Finie" }.seqTotal)
    }

    @Test
    fun convertitUneReponseVide() {
        val c = Supabase.convertir("""{"items":[],"courses":null,"categories":[],"sequences":[]}""")
        assertEquals(0, c.liste.length())
        assertNull(c.coursesRestants)
        assertTrue(c.categories.isEmpty())
    }
}

class CompleterTest {
    @Test
    fun casCommunsAvecLAppliWeb() {
        // Mêmes cas que ligneComplete dans tests/logique.test.mjs.
        val f = listOf("../../tests/cas-communs/completer.json", "../tests/cas-communs/completer.json", "tests/cas-communs/completer.json")
            .map { java.io.File(it) }.first { it.exists() }
        val cas = org.json.JSONObject(f.readText()).getJSONArray("cas")
        for (n in 0 until cas.length()) {
            val c = cas.getJSONObject(n)
            val type = if (c.isNull("type")) null else c.getString("type")
            val l = Supabase.ligneComplete(c.getString("texte"), type, "widget", "2026-12-07T18:00:00Z")
            org.junit.Assert.assertEquals(c.getString("titre"), l.getString("titre"))
            org.junit.Assert.assertEquals(if (c.isNull("details")) null else c.getString("details"), if (l.isNull("details")) null else l.getString("details"))
            org.junit.Assert.assertEquals(if (c.isNull("horizon")) null else c.getString("horizon"), l.optString("horizon").ifEmpty { null })
            org.junit.Assert.assertEquals("a_faire", l.getString("etat"))
            org.junit.Assert.assertEquals(c.getString("texte").trim(), l.getString("texte_brut"))
        }
    }
}
