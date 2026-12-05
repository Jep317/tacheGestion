// Tests unitaires du rendu des notes (editeur.js) : Markdown -> HTML sûr, aperçu texte, liens [[…]].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rendreMarkdown, texteSimple, tempsDeLecture, nombreDeMots, cleTitre, liensDe, renommerDansTexte } from '../editeur.js';

test('Markdown : titres, paragraphes, listes, citation, trait', () => {
  assert.equal(rendreMarkdown('# Grand\n### Petit'), '<h2>Grand</h2><h3>Petit</h3>');
  assert.equal(rendreMarkdown('ligne 1\nligne 2\n\nautre'), '<p>ligne 1<br>ligne 2</p><p>autre</p>');
  assert.equal(rendreMarkdown('- a\n* b\n• c'), '<ul><li>a</li><li>b</li><li>c</li></ul>');
  assert.equal(rendreMarkdown('1. a\n2) b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(rendreMarkdown('- a\n1. b'), '<ul><li>a</li></ul><ol><li>b</li></ol>');
  assert.equal(rendreMarkdown('> un\n> deux'), '<blockquote>un<br>deux</blockquote>');
  assert.equal(rendreMarkdown('avant\n---\naprès'), '<p>avant</p><hr><p>après</p>');
  assert.equal(rendreMarkdown(''), '');
  assert.equal(rendreMarkdown(null), '');
  assert.equal(rendreMarkdown('a\r\nb'), '<p>a<br>b</p>');
});

test('Markdown : mise en forme dans la ligne', () => {
  assert.equal(rendreMarkdown('**gras** *ital* _ital_ ~~barré~~'), '<p><strong>gras</strong> <em>ital</em> <em>ital</em> <s>barré</s></p>');
  assert.equal(rendreMarkdown('nom_de_fichier et 2*3*4'), '<p>nom_de_fichier et 2*3*4</p>');
  assert.equal(rendreMarkdown('[site](https://exemple.fr)'), '<p><a href="https://exemple.fr" target="_blank" rel="noopener">site</a></p>');
});

test('Markdown : le HTML saisi est neutralisé (pas d\'injection)', () => {
  const h = rendreMarkdown('<img src=x onerror=alert(1)> **<script>**');
  assert.ok(!h.includes('<img') && !h.includes('<script'), h);
  assert.ok(h.includes('&lt;img'));
  // Seuls les liens http(s) deviennent des liens : pas de javascript:
  assert.ok(!rendreMarkdown('[x](javascript:alert(1))').includes('<a '));
  // Un titre de note avec des guillemets ne sort pas de l'attribut
  assert.ok(rendreMarkdown('[["><b>x]]').includes('data-note="&quot;&gt;&lt;b&gt;x"'));
});

test('Markdown : images (stockage privé ou https), seules sur leur ligne', () => {
  assert.match(rendreMarkdown('![photo](images/2026-12/a.webp)'), /<figure class="note-image"[^>]*data-md="images\/2026-12\/a.webp"><img data-stockage="images\/2026-12\/a.webp" alt="photo"/);
  assert.match(rendreMarkdown('![](https://exemple.fr/a.png)'), /<img src="https:\/\/exemple.fr\/a.png"/);
  assert.ok(!rendreMarkdown('![x](http://non-securise.fr/a.png)').includes('<img'));
});

test('Liens entre notes [[…]]', () => {
  const h = rendreMarkdown('Voir [[Impro|la note]] et [[ Banque  d\'exos ]].');
  assert.match(h, /<a class="lien-note" href="#" data-note="Impro"[^>]*>la note<\/a>/);
  assert.match(h, /data-note="Banque d&#39;exos"/);
  // Un « _ » ou « * » dans un titre ne casse pas la mise en forme
  assert.match(rendreMarkdown('[[a_b_c]] et _ital_'), /data-note="a_b_c"[^>]*>a_b_c<\/a> et <em>ital<\/em>/);
  // Un chiffre dans le texte n'est pas pris pour un lien mis de côté
  assert.equal(rendreMarkdown('0 1 2'), '<p>0 1 2</p>');
});

test('cleTitre, liensDe, renommerDansTexte', () => {
  assert.equal(cleTitre('  Impro   Théâtre '), 'impro théâtre');
  assert.equal(cleTitre('é'), 'é'); // même titre écrit avec un accent combiné
  assert.deepEqual(liensDe('[[A]] [[a]] [[B|bé]] [[]]'), ['a', 'b']);
  assert.deepEqual(liensDe(null), []);
  assert.equal(renommerDansTexte('[[Vieux]] et [[vieux|alias]] et [[Autre]]', 'Vieux', 'Neuf'), '[[Neuf]] et [[Neuf|alias]] et [[Autre]]');
});

test('Aperçu texte et temps de lecture', () => {
  assert.equal(nombreDeMots('**un** deux\n- trois'), 3);
  assert.equal(nombreDeMots(''), 0);
  assert.equal(tempsDeLecture('mot '.repeat(500)), 2);
  assert.equal(tempsDeLecture('court'), 1);
});

test('Cas communs avec le widget Android (tests/cas-communs/markdown.json)', () => {
  const { cas } = JSON.parse(readFileSync(new URL('./cas-communs/markdown.json', import.meta.url), 'utf8'));
  assert.ok(cas.length >= 5);
  for (const c of cas) {
    assert.equal(texteSimple(c.md), c.texteSimple, JSON.stringify(c.md));
    assert.equal(tempsDeLecture(c.md), c.tempsDeLecture);
  }
});
