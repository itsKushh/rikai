# Rikai — repères de développement

Rikai est une application native Windows x64 (build 20348+), en Rust 2024 et GPUI-CE, avec un moteur Python local et des compagnons mobiles séparés. Consulter le [README](README.md) pour les parcours, [releases/](releases/) pour leur évolution et le [Cargo.toml](Cargo.toml) racine pour la version. Pour les choix techniques, voir [l’architecture](docs/ARCHITECTURE.md). Le plan initial décrit les premières versions.

## Branches, compilation et mises à jour

- **Développement** — Vérifier `git status -sb` et les branches d’`origin` (itsKushh/rikai). Utiliser la branche de test indiquée pour la tâche. Le dépôt a plusieurs branches par sujet (`test/*`, `feat/*`), sans branche permanente `dev` identifiée. Pour un nouveau sujet sans branche désignée, créer une branche dédiée depuis `main` à jour.
- **Tester sans publier** — [windows.yml](.github/workflows/windows.yml) s’exécute sur PR, sur push vers `main` et manuellement. Sans PR ouverte, un push sur une branche de test ne lance pas la compilation. Lancer « Compilation Windows x64 » sur cette branche pour récupérer l’artefact `Rikai-Windows-x64`. Activer `music_preview` pour tester aussi l’éditeur Spotify. `package_run` permet de retester un installeur compatible de la même branche.
- **Publier** — Uniquement pour une livraison demandée, mettre à jour la version du workspace et `Cargo.lock`, ajouter `releases/vX.Y.Z.md` et, pour les traductions, `releases/vX.Y.Z.i18n.json`. Après succès de `installer-test`, un push **ou un lancement manuel sur main** peut créer ou publier la release `vX.Y.Z` avec `Rikai-Setup-x64.exe`. Une version déjà publique reste intacte. Une PR ne publie rien.
- **Client installé** — Suivre `ui.rs` → `services.rs` → `ai-worker/updates.py` et la fenêtre dans `settings.rs`. Vérification automatique désactivable au démarrage ou manuelle dans les paramètres. Seule une version publique stable plus récente sur GitHub Releases est proposée. Conserver la confirmation, la vérification de taille et SHA-256, le second contrôle avant installation et le choix de redémarrer ou fermer.

## Interface et composants maison

Les noms de fichiers Rust seuls renvoient à [crates/desktop/src/](crates/desktop/src/), ceux du moteur Python à [ai-worker/](ai-worker/). Reprendre le composant existant et ses états avant de créer une variante.

| Besoin | Point d’entrée |
| --- | --- |
| Ajouter une page ou un module | `page.rs` (`Page`), `ui.rs` (`Desk::go`, état, fermeture), `modules.rs` (`module_cards`), `view.rs` (`page_body`), `workspace.rs` (barre, onglet actif, fil d’Ariane, disposition et rendu spécial). |
| Couleurs, relief, icônes | `appearance.rs` fournit `Palette` graphite/claire, `panel()` dégradé de rayon 16 px, `bevel()`, `pressed()`, `glyph()`, `brand()` et `interface_font()` (Inter et polices de secours). Utiliser les SVG de `assets/nucleo/`. |
| Contrôles | `view.rs` fournit `action`, `button`, `window_button`, `control`, les variantes `Button`, `ControlHint`, `input`, `checkbox`, `toggle`, `meter`, `bar`, `row`, `col` et `table_row`. Conserver les identifiants stables, le focus clavier, les libellés accessibles, le survol, l’appui et les infobulles des icônes seules. |
| Navigation et dialogues | `window_frame.rs` pour la fenêtre, `workspace.rs` pour `strip`, l’inspecteur, les tiroirs et `notice`. Réutiliser `Desk::ask` pour les confirmations, `preferences_panel.rs` pour `sidebar`, `sheet`, `overlay` et `source_field`, `budgets.rs` pour les curseurs. |
| Lecture et défilement | `scroller.rs` propose `ScrollArea`, `Wheel` et `rail` pour contenu ou liste virtualisée. `record.rs` gère les menus, l’historique et les exports. `dialogue.rs` contient les cartes de passage, la barre de lecture, les corrections et `searchable_choice_panel`. |

- Les constantes `CONTROL_*` définissent la géométrie des boutons (minimum 28 px, marges internes 9 × 3, rayon 11, texte 12, icône 15, espacement 6). `music.rs` les injecte dans Tournois. Garder [controls.css](assets/tournament/controls.css) cohérent avec ces valeurs, car le mobile le reprend aussi. Dans Tournois, réutiliser `action`, `tool`, `field`, `popover` et `notify` de `controls.js`. Spotify a ses propres feuilles dans `ai-worker/music_assets/`. L’installeur WPF reprend les codes visuels dans `packaging/Setup/`.
- Réutiliser `motion`, `glide`, `reveal` et les transitions des panneaux. Vérifier la réduction des animations, les deux thèmes, la fenêtre initiale 1120 × 740 et le minimum 640 × 440 (barre compacte sous 900 px). Pour les WebViews, vérifier aussi le masquage, le fond et le retour du focus après une modale.
- **Langues** — Clés françaises dans `assets/locales.json`, puis traductions dans l’ordre EN, ES, RU, JA, ZH. Utiliser `tr` et `i18n::message` pour l’interface, `raw_label` ou le texte brut pour les données utilisateur. Préserver les paramètres positionnels. Vérifier aussi `assets/tournament/locales.js`, `music-locales.json`, `mobile/labels.json` et `packaging/Setup/strings.tsv` selon la surface. Les langues de traduction sont distinctes.

## Fonctionnalités et données à préserver

- **Capture et bibliothèque** — `crates/audio-capture` isole les arbres de processus WASAPI choisis, avec micro séparé, pistes PCM mono 16 kHz, pause et récupération. Une racine redémarrée exige une nouvelle sélection. `crates/meeting-storage` gère SQLite/FTS, projets, extraits, voix, corrections, versions et exports sous `%LOCALAPPDATA%\Rikai`. Ajouter les migrations numérotées à `migrations/` et à `Library::open`. Tester la réouverture d’une ancienne base et l’invalidation des traductions après correction.
- **Traitements** — Garder les tâches longues hors du rendu GPUI (`Event`, `Desk::tick`, `apply`). [IPC v1](docs/IPC.md) entre `worker.rs` et `ai-worker/worker.py`, un travail par processus, JSON ligne par ligne sur stdout, journaux sur stderr, progression, annulation et une seule réponse terminale. Rust valide et publie les résultats en transaction. Préserver le consentement pour les modèles, les profils vocaux et chaque résumé distant.
- **Médias et direct** — `modules.rs` regroupe import, raccourcis, projets et suivi entre échanges. `processing.py`, `voices.py`, `summary.py` et `translation.py` traitent les enregistrements. Pour le direct, suivre `live.rs`, `live_transcript.rs`, `live.py` et `live_voices.py`. Distinguer les hypothèses provisoires des passages confirmés et leurs corrections de locuteur.
- **Tournois** — `assets/tournament/` contient le moteur (`engine.js`), l’éditeur, les contrôles, le planning, les scores, les récompenses et les exports. Conserver le stockage WebView `rikai.tournaments.v1`. Déclarer les ressources embarquées dans `tournament.rs`. Synchroniser `form.js` avec `tournament_form.rs`, les messages avec le pont de `music.rs` et la dictée avec `voice*.js` et `ai-worker/tournament_*.py`. Restaurer le volume à la fin de la dictée, y compris en cas d’annulation (`crates/audio-capture/src/ducking.rs`).
- **Spotify/OBS** — `music.rs` héberge les deux éditeurs WebView2. Le service persistant `--music-service` utilise `music_service.py`, `spotify.py` et `music_assets/` sur `127.0.0.1:43821`. Séparer l’accès éditeur et la source OBS en lecture seule. Garder les démos dans l’éditeur et les identifiants locaux hors du dépôt. Tester les proportions de Décalé, Superposé et Affiche avec `scripts/test-music-window.py`. Pour Canvas, préserver les accords distincts pour Artwork API, l’album et la durée, et la liaison Spicetify locale. Vérifier l’identifiant exact ou la correspondance régionale fournie par Spotify. La clé de l’extension reste distincte des clés OBS et éditeur. Ne jamais servir le script personnalisé dans les ressources web.
- **Contrôle à distance** — Le panneau `remote.rs` pilote `crates/remote` sur réseau privé. Conserver le démarrage désactivé, l’accord sur le PC, les droits séparés, la révocation et l’arrêt d’urgence. `mobile/web/` partage l’interface Android/iOS, Java et Swift gèrent le transport et les secrets. Préserver le pointage après rotation et zoom du plein écran (`mobile/tests/layout.cjs`) et la lecture des commandes pendant une écriture TLS lente (test `sustained_remote_session`). Modifier les sources puis régénérer `mobile/Resources/` via `mobile/prepare.cjs`. Voir le [protocole et les essais sur appareils](docs/REMOTE_CONTROL.md).

## Vérifier selon le changement

- Dans le cloud Linux, `bash scripts/setup-cloud.sh` prépare Rust et Python 3.12 puis exécute les tests Rust et Python. Pour relancer les suites avec les outils déjà installés, depuis la racine du dépôt sous Linux, utiliser les commandes suivantes.

  ```bash
  export CARGO_HOME="${RIKAI_TOOLS:-/workspace/.rikai-tools}/cargo"
  export RUSTUP_HOME="${RIKAI_TOOLS:-/workspace/.rikai-tools}/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
  cargo test --locked --workspace
  ai-worker/.venv/bin/python -m unittest discover -s ai-worker/tests -v
  ```

- Pour Tournois et le mobile, lancer `node tests/tournament.cjs` et `npm --prefix mobile test`. [companion.yml](.github/workflows/companion.yml) teste les PR sur les chemins concernés ou se lance manuellement. Il produit un APK de test et compile pour le simulateur iOS.
- Sous Windows x64, suivre le [README](README.md) et la [recette Windows](docs/VALIDATION.md). `scripts/build-windows.ps1` assemble Rust, le worker PyInstaller, Inno Setup et l’interface WPF. Tester les éditeurs avec `rikai.exe --module=spotify` et `rikai.exe --module=tournament`. Respecter le correctif local `vendor/gpui_ce_windows`. Les tests Linux ne couvrent pas le rendu GPUI, WASAPI réel ni l’installeur. Réserver `GPUI_RENDER_ALLOW_MISSING_DXBC` au contrôle de types, jamais à la distribution.
