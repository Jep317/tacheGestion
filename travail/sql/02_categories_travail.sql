-- Les catégories de départ de la maison (Maison, Enfants, Voiture…) n'ont rien à faire au travail :
-- la base locale démarre sans catégorie ; on les crée dans l'appli (⚙ à côté des catégories).
delete from public.categories where nom in ('Maison', 'Enfants', 'Voiture', 'Achats', 'Administratif')
  and not exists (select 1 from public.items i where i.categorie_id = categories.id);
