<div align="center">
  <img src="./docs/images/rikai.png" width="112" height="112" alt="Icône de Rikai" />
  <h1>Rikai</h1>
  <p>Enregistrez le son de vos applications et de votre micro sur Windows, retrouvez un passage et remontez du compte rendu aux mots prononcés.</p>
  <p>
    <a href="https://github.com/itsKushh/rikai/releases/latest"><img src="https://img.shields.io/github/v/release/itsKushh/rikai?style=flat-square&amp;label=version&amp;color=455a64" alt="Dernière version publiée" /></a>
    <a href="https://github.com/itsKushh/rikai/actions/workflows/windows.yml"><img src="https://github.com/itsKushh/rikai/actions/workflows/windows.yml/badge.svg?branch=main" alt="État de la compilation et des tests Windows" /></a>
    <img src="https://img.shields.io/badge/Windows-x64-226998?style=flat-square" alt="Plateforme Windows x64" />
    <img src="https://img.shields.io/badge/Rust-GPUI--CE-41434a?style=flat-square&amp;logo=rust" alt="Interface native en Rust et GPUI-CE" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/licence-propri%C3%A9taire-595361?style=flat-square" alt="Licence propriétaire" /></a>
  </p>
  <p><strong><a href="https://github.com/itsKushh/rikai/releases/latest/download/Rikai-Setup-x64.exe">Télécharger pour Windows x64</a></strong> · <a href="https://github.com/itsKushh/rikai/releases">Notes de version</a></p>
</div>

Rikai est une application de bureau native qui enregistre le son des applications que vous choisissez et conserve votre microphone sur une piste séparée. Après l’enregistrement, vous pouvez rechercher une phrase, réécouter l’extrait correspondant et vérifier une décision citée dans le compte rendu. Une fois les modèles téléchargés, la transcription, la traduction et le résumé fonctionnent sur votre ordinateur, hors ligne.

<p align="center">
  <img src="./docs/images/transcription.jpg" width="900" alt="Un enregistrement dans Rikai avec ses passages horodatés, les commandes de lecture et le choix de la langue de traduction." />
</p>

## Réaliser sa première capture

1. **Installez Rikai.** Exécutez `Rikai-Setup-x64.exe` sous Windows x64 (build 20348 ou ultérieure, dont Windows 11). Dès l’ouverture de l’installeur, choisissez sa langue et le dossier de destination. La même fenêtre compacte affiche la progression pour l’application, le moteur audio et les raccourcis de votre compte Windows. Lors d’une mise à niveau, fermez l’ancienne application pour que Rikai puisse reprendre sa bibliothèque.
2. **Choisissez un modèle de transcription.** Dans **Paramètres → Modèles**, choisissez le profil suggéré pour votre PC, puis **Télécharger**. La barre de progression indique le volume reçu. Vous pouvez aussi sélectionner un modèle Faster-Whisper déjà présent sur votre disque.
3. **Réglez les sources.** Cliquez sur **Enregistrer**, saisissez un titre, choisissez les applications et, si nécessaire, un microphone. Si une application manque, faites-lui jouer un son. Avec **Tester les niveaux**, parlez et ajustez chaque source pour viser des crêtes entre −18 et −6 dBFS.
4. **Enregistrez, puis relisez.** Informez les participants et cliquez sur **Démarrer l’enregistrement**. À l’arrêt, Rikai finalise les pistes et lance la transcription si un modèle est configuré. Dans **Transcription**, cliquez sur la lecture pour écouter un passage ou sur ses mots pour corriger le texte.

La capture suit chaque application sélectionnée et ses processus enfants. Les participants d’un même appel Discord partagent donc une piste. Plusieurs onglets d’un navigateur peuvent aussi se retrouver sur la même piste.

## Explorer un enregistrement

| Besoin | Dans Rikai |
| --- | --- |
| Retrouver une intervention | La bibliothèque recherche les titres, les paroles et les intervenants. Un résultat dans la transcription ouvre le passage correspondant. Des filtres permettent de préciser le projet, le tag ou la date. |
| Vérifier qui parle | Le micro a sa propre piste. Avec les modèles de segmentation et d’empreintes vocales configurés, Rikai peut distinguer les voix distantes. Vous confirmez les noms proposés et recueillez l’accord de la personne avant de créer un profil vocal. |
| Comprendre un passage dans une autre langue | Le bouton de traduction permet de rechercher une langue parmi 100. Le texte traduit est conservé à côté de l’original. Une correction de l’original invalide ses anciennes traductions. |
| Comprendre un enregistrement | Le résumé commence par un aperçu, puis regroupe les sujets avec des références aux paroles. Selon l’échange, il peut aussi relever une difficulté, une piste de travail ou un engagement. Les versions précédentes restent consultables. |
| Partager un résultat | Exportez le compte rendu seul ou avec la transcription en Markdown, texte ou JSON. Le bouton d’export d’un passage enregistre l’extrait audio en WAV. |

## Importer, classer et comparer

- Dans **Modules → Export audio et vidéo vers texte**, ouvrez un fichier audio ou vidéo. Rikai affiche ses informations, extrait la première piste audio et la transcrit avec le modèle sélectionné. Vous pouvez aussi déposer un fichier sur l’accueil.
- Dans **Bibliothèque**, **Créer un projet** rassemble des enregistrements et des traductions. Ouvrez le dossier pour y ajouter des éléments. Le module **Suivi entre échanges** compare deux transcriptions et permet de retrouver chaque passage dans sa source.
- Dans **Paramètres → Raccourcis**, choisissez les touches de démarrage de capture et de marquage d’un extrait. Par défaut, **F8** démarre une capture et **F9** marque les 30 dernières secondes lorsque Rikai est au premier plan. La durée se règle entre 1 et 90 secondes. Les extraits se retrouvent dans la fiche de l’enregistrement.
- Lors de la configuration d’un enregistrement, le champ de contexte facultatif permet de préciser les noms et termes attendus par le modèle.

## Traduire en direct

Ouvrez **Modules → Traduction en direct**. Dans les **Paramètres** du module, choisissez les applications et le microphone sous **Audio**, puis la **Langue cible** sous **Traduction**. Fermez le panneau et cliquez sur **Enregistrer**. Les premiers mots traduits apparaissent avec la mention **Provisoire**. À la fin de la prise de parole, le modèle de transcription relit le passage et M2M100 confirme ou révise la traduction. Le délai affiché en millisecondes va de la dernière activité vocale détectée à la réception du résultat final dans la fenêtre. Il varie avec le modèle, le nombre de sources et la charge du PC. **Arrêter** termine le dernier passage. Les pistes audio du direct sont temporaires. Les passages confirmés et leurs traductions sont conservés dans la bibliothèque. Vous pouvez les classer dans un projet et exporter la traduction à la fin du direct.

Pour distinguer plusieurs personnes sur un même micro, installez **Identification des voix** dans **Paramètres → Dépendances**, puis cochez **Identifier les intervenants** dans **Traduction → Paramètres → Voix**. Les numéros restent associés aux voix pendant la session. Lorsqu’une réplique est marquée **Intervenant incertain**, Rikai réexamine le contexte sonore récent de la même source. Une attribution plus précise apparaît directement sur la ligne, en conservant son texte et sa traduction. Si plusieurs personnes parlent en même temps, Rikai peut signaler **Voix superposées**. Les suggestions de noms utilisent uniquement les profils vocaux locaux préalablement autorisés, lorsque **Proposer les voix connues** est activé.

## Monter un extrait avec Clips

Ouvrez **Modules → Clips** pour monter en plein écran un extrait de trois minutes maximum. Déposez une vidéo ou collez un lien public Twitch, YouTube ou Kick que vous êtes autorisé à importer. Certaines plateformes limitent l’accès. Dans ce cas, utilisez votre propre fichier local.

**Format** s’ouvre à l’import et propose huit dispositions. Ajustez séparément les cadrages de la webcam et du jeu. Un clic droit sur la timeline permet de couper à la souris ou à la tête de lecture. **Sons** propose la préécoute de 152 bruitages et quatre jingles hors ligne.

Dans **Format**, **Caméra à gauche** et **Caméra à droite** placent une grande incrustation sur le jeu. Sélectionnez une zone puis ouvrez **Upscale IA** pour améliorer la facecam ou le gameplay séparément. Les quatre modèles se téléchargent à la demande. Le calcul s’effectue en pause et à l’export. Dans **Paramètres → Calcul**, **CUDA** sélectionne le GPU NVIDIA pour l’upscale via DirectML et l’encodage H.264 via NVENC. **CPU** conserve l’upscale logiciel et x264. La fenêtre d’export indique les moteurs utilisés. [Comparer les modèles et les temps de calcul](docs/CLIPS.md#améliorer-une-zone-avec-upscale-ia).

Glissez les calques sur l’aperçu et double-cliquez sur un texte pour le modifier. Réglez les animations dans **Propriétés**. Tirez les coins supérieurs des éléments de la timeline pour régler la durée et l’intensité des fondus.

**Montage auto** retire les silences, applique un zoom discret et génère les sous-titres si un modèle de transcription est installé. Ajustez le cadrage et les calques dans l’aperçu. Exportez le MP4 et les sous-titres SRT dans `%USERPROFILE%\Videos\Rikai`. Voir le [guide, le cahier des charges et la feuille de route de Clips](docs/CLIPS.md).

## Afficher Spotify dans OBS

Chaque utilisateur connecte sa propre application Spotify. Pour le premier branchement :

1. Ouvrez **Modules → Musique en direct → Connecter Spotify**, puis **Ouvrir le Dashboard Spotify**.
2. Créez une application avec la **Web API**. Enregistrez l’URI de redirection exacte `http://127.0.0.1:43821/`.
3. Collez son **Client ID** dans Rikai sur votre PC et autorisez la lecture du morceau dans votre navigateur. Aux connexions suivantes, un clic suffit.

Rikai conserve le Client ID dans `%LOCALAPPDATA%\Rikai\music\spotify-client-id.txt` et protège le jeton de session avec Windows. Les installations issues des versions avec un identifiant partagé demandent cette configuration une fois. Pour remplacer l’application locale, déconnectez Spotify puis choisissez **Changer d’application Spotify**.

Copiez l’adresse indiquée dans **Source navigateur OBS** et collez-la dans une source navigateur aux dimensions indiquées à côté du bouton de copie (**480 × 120 px** en mode classique) sur le même PC. Rikai renouvelle la lecture en arrière-plan pendant que vous utilisez ses autres modules. L’adresse de la source est conservée au redémarrage. L’éditeur utilise Microsoft Edge WebView2. Le raccourci de lancement `rikai.exe --module=spotify` ouvre directement la configuration.

Dans **Profils**, créez une configuration par scène. Chaque profil possède une adresse OBS distincte. Le premier conserve l’adresse existante. Les raccourcis du module agissent sur le profil actif. L’historique animé conserve au maximum trois pochettes en mémoire et reste désactivé par défaut.

Dans **Apparence**, choisissez parmi 18 lecteurs. Cinématique reprend un générique de film. Dynamic Island se réduit en capsule pendant la lecture. Liquid Glass et Spotify Glass réfractent la pochette ou le Canvas à l’intérieur du widget quand WebGL est disponible. Le mode économique désactive cet effet. Chaque lecteur mémorise son choix de pochette (image, Canvas, vinyle, CD illustré, CD miroir ou aucune). Le mode Ultra minimaliste affiche le titre et l’artiste sur une ligne transparente, avec une couleur de texte personnalisable. Le lecteur CMD peut afficher le nom de profil Spotify. Si une ancienne connexion affiche « Invité », reconnectez votre compte pour autoriser l’accès au profil.

Les variantes **Décalé**, **Superposé** et **Affiche** conservent leurs proportions quand la source navigateur rétrécit. Pour garder le texte lisible, utilisez la taille indiquée dans Rikai puis redimensionnez la source dans la scène OBS.

Dans **Apparence de la pochette → Canvas**, deux sources facultatives peuvent fonctionner séparément ou ensemble. Les deux sont désactivées par défaut. Le widget lit la vidéo en boucle et sans son depuis Spotify, dans l’aperçu et dans OBS. La pochette reste visible si aucune vidéo ne peut être lue. La réduction des animations suspend la vidéo.

- **Rechercher les Canvas en direct** transmet le titre et l’artiste à [Artwork API](https://artwork.boidu.dev/). Une option séparée autorise l’envoi de l’album et de la durée pour distinguer les éditions. Rikai essaie l’artiste principal, des variantes du titre et la liste des artistes, puis vérifie l’identifiant du morceau ou celui de l’édition d’origine indiquée par Spotify. Les erreurs temporaires déclenchent une nouvelle tentative automatique.
- **Utiliser Spotify pour Windows avec Spicetify** permet à une extension locale de demander le Canvas du morceau par son identifiant. Sa réponse est prioritaire. Cette intégration expérimentale dépend des versions de Spotify et de Spicetify et de l’accès au réseau local. Pour éviter tout envoi à Artwork API, désactivez la recherche externe. L’extension ne lit aucun jeton de connexion Spotify.

**Installation facultative de l’extension** — Si vous utilisez déjà [Spicetify](https://spicetify.app/docs/), activez l’option dans Rikai. Le fichier privé `%LOCALAPPDATA%\Rikai\music\rikai-canvas.js` est alors généré sur ce PC. Il contient une clé propre à la liaison locale. Ne le partagez pas. Dans PowerShell, avec le dossier d’extensions standard de Spicetify, exécutez une fois les commandes suivantes. La dernière redémarre Spotify.

```powershell
Copy-Item -LiteralPath "$env:LOCALAPPDATA\Rikai\music\rikai-canvas.js" -Destination "$env:APPDATA\spicetify\Extensions\rikai-canvas.js"
spicetify config extensions rikai-canvas.js
spicetify apply
```

Acceptez l’accès local si Spotify le demande. L’extension interroge Rikai sur `127.0.0.1:43821` et transmet uniquement l’identifiant du morceau et l’adresse du Canvas Spotify. Vous pouvez couper la réception dans Rikai. Pour retirer l’extension, exécutez `spicetify config extensions rikai-canvas.js-` puis `spicetify apply`.

Les trois boucles de démonstration restent locales et réservées à l’éditeur. Les images de démonstration proviennent de la NASA (PIA12348, AS08-14-2383, PIA12110).

Le bouton **Journal du stream** ouvre l’historique de la session en cours. Chaque ligne affiche le temps écoulé depuis le démarrage du service, le titre et l’artiste. Une pause suivie d’une reprise garde une seule entrée. L’historique reste dans Rikai.

Dans **Animations**, essayez **Dépliage** à l’entrée, **Retour en pochette** à la sortie et **Relève verticale** au changement de morceau. Le widget se centre dans la source OBS. Les textes longs défilent lentement en aller-retour. L’indicateur facultatif à sept barres suit l’état de lecture Spotify. Le vinyle peut tourner dans les deux sens.

Dans **Animations → Réglages avancés**, activez **Ajuster chaque élément** et choisissez l’élément, la transition et le style. Chaque effet retrouve ses réglages quand vous le sélectionnez à nouveau. Pour une courbe **Bézier**, déplacez les poignées de début et de fin. Faites glisser le cercle central pour ajouter un point intermédiaire et ajuster ses tangentes. Les flèches du clavier déplacent la poignée sélectionnée par pas de 1 %, ou de 10 % avec Maj.

Dans **Diffusion**, cliquez sur le titre d’une carte pour régler son apparence dans l’aperçu. L’interrupteur contrôle sa diffusion dans OBS. La file d’attente et l’historique ont chacun leurs réglages. Le style **Intégré** prolonge le fond derrière les coins du lecteur. L’animation **Depuis le widget** fait glisser le bandeau depuis le bord choisi, à l’entrée comme à la sortie.

Dans **Placement**, faites glisser le widget entier ou choisissez un élément dans la liste. Sous **Point d’ancrage**, cliquez sur **Choisir dans l’aperçu** puis sur un point du lecteur. Vous pouvez aussi déplacer le point avec les flèches et valider avec Entrée ou annuler avec Échap. Pour garder le haut du lecteur Compact fixe quand le bandeau se déploie en dessous, choisissez 50 % à l’horizontale et 0 % à la verticale. Chaque variante conserve son propre ancrage dans le profil.

Pour un bandeau ou un QR extérieur, reportez dans OBS les dimensions de source recommandées près du bouton de copie. Sur une source plus petite, Rikai réduit l’ensemble pour éviter de couper le contenu. Vérifiez la lecture du QR à la taille de diffusion.

Les morceaux d’exemple sont réservés à l’éditeur. OBS masque le widget après déconnexion ou après 15 secondes sans confirmation de Spotify. Lorsque Spotify confirme qu’aucun morceau n’est joué, le widget suit vos réglages de visibilité.

## Contrôler le PC depuis un téléphone

Dans **Modules → Contrôle à distance**, choisissez le réseau privé et activez le service. Vérifiez les écrans partagés, scannez le QR avec le compagnon Rikai puis confirmez le téléphone sur le PC. **Ctrl + Alt + F11** coupe le service par défaut. Le module reste inactif au démarrage.

Le [guide du contrôle à distance](docs/REMOTE_CONTROL.md) décrit les droits, la compilation Android et iOS, le protocole et les essais à réaliser sur matériel. Il faut Rikai 0.16.0 ou une version ultérieure sur Windows. Le compagnon mobile s’installe séparément.

## Organiser un tournoi

Ouvrez **Modules → Tournois**. Vous pouvez démarrer la Coupe Horizon avec ses huit équipes d’exemple, ou choisir **Nouveau tournoi** pour préparer votre événement. Confirmez les inscriptions dans **Équipes**. Dans **Tableau**, cliquez sur une rencontre pour régler son BO avant le départ, puis pour saisir son score pendant le tournoi.

Le bouton micro ouvre la bulle de dictée en bas à droite. Son indicateur suit votre voix et les dernières modifications apparaissent juste au-dessus. Vous pouvez parcourir le tableau ou éditer une équipe pendant l’écoute. La dictée utilise les modèles de transcription et de résumé local sélectionnés. « 2s » désigne deux joueurs par équipe dans le jeu choisi. « Mets 100 € de cash prize, répartis-les de manière décroissante sur le podium » attribue 50 €, 30 € et 20 €. Une demande de lower bracket ou de reset en élimination simple propose le passage en double élimination. Dictez ensuite les équipes, les créneaux, les pauses ou les récompenses. Le bouton **Terminer la dictée** traite la dernière phrase.

Quand le micro de dictée est prêt, Rikai baisse progressivement les autres applications à 6 % de leur volume initial dans le mélangeur Windows. Le volume remonte à la fin de l’écoute, y compris si vous annulez. Si vous réglez manuellement une application pendant la dictée, son nouveau niveau est conservé.

La dictée affiche l’onglet concerné et fait défiler le tableau jusqu’à la rencontre modifiée. Depuis la liste des tournois, dites « Ouvre la Coupe Atlas » ou « Montre-moi le planning de la Coupe Atlas ». Le micro reste actif. Dans le tournoi, essayez « Va voir dans les équipes », « Va check le planning », « Tous les huitièmes en BO1 » ou « Dans les pauses, retire Introduction du tournoi ». « Retourne à la liste des tournois » rouvre le hub. Si plusieurs pauses portent le même nom, précisez leur numéro.

La bulle garde en mémoire les quatre dernières consignes appliquées au tournoi pendant la dictée. Après « Mets 1 000 euros sur le podium en parts décroissantes », dites « Finalement, mets plutôt 100 euros entre le top 1 et le top 2 seulement ». Les places restantes conservent leurs proportions, soit 62,50 € et 37,50 €. « 70/30 » change ensuite la répartition. Depuis le hub, demandez à voir les équipes puis répondez au choix du tournoi par son nom. Changer de tournoi ou terminer la dictée efface le contexte précédent.

**Planning** numérote les séries dans l’ordre de passage. Un BO7 qui se termine 4–2 occupe un seul numéro et dure six manches. Le planning répartit les rencontres et les pauses dans vos journées en supposant un seul terrain. **Récompenses** attribue un lot ou une part du cash prize par place ou par équipe. Le tournoi est enregistré sur ce PC. Le menu d’export permet d’en conserver une copie complète en JSON, ou de partager le planning en CSV et PDF.

## Modèles et accélération

Les modèles se téléchargent à la demande. Les profils déjà installés conservent leurs fichiers et leur sélection. Consultez le [comparatif des modèles locaux](docs/MODELES.md) pour les résultats en français, les licences, la mémoire et les limites.

**Transcription sur CPU.** Dans **Paramètres → Modèles**, essayez **Parakeet v3** pour le direct en français, **Cohere 2** pour les enregistrements à relire, **Cohere 2 Nano** pour réduire le téléchargement ou **Qwen3-ASR** pour la reconnaissance multilingue. Les quatre profils ONNX fonctionnent localement en INT8. Le calcul CUDA reste disponible pour la traduction en direct.

**Whisper.** Pour la transcription, les profils **Rapide**, **Équilibré**, **Haute qualité** et **Précision Turbo** correspondent respectivement à Whisper base, small, medium et large-v3-turbo. Avec le mode **Français**, le champ **Vocabulaire français** permet d’ajouter noms propres, sigles et expressions pour aider le moteur à réexaminer les passages incertains.

| Composant facultatif | Où le trouver | Téléchargement indicatif |
| --- | --- | ---: |
| Cohere Transcribe 2 Nano | **Paramètres → Modèles → Cohere 2 Nano** | 489 Mo |
| NVIDIA Parakeet TDT 0.6B v3 | **Paramètres → Modèles → Parakeet v3** | 660 Mo |
| Qwen3-ASR 0.6B et ForcedAligner 0.6B | **Paramètres → Modèles → Qwen3-ASR** | 1,74 Go |
| Cohere Transcribe 2 | **Paramètres → Modèles → Cohere 2** | 2,20 Go |
| Qwen3.5 2B Q4_K_M | **Paramètres → Modèles → Résumé compact** | 1,28 Go |
| Qwen3.5 4B Q4_K_M | **Paramètres → Modèles → Résumé avancé** | 2,74 Go |
| Whisper large-v3-turbo pour la transcription | **Paramètres → Modèles → Précision Turbo** | 1,62 Go |
| Moteur NVIDIA pour accélérer la transcription | **Paramètres → Dépendances → Installer le moteur NVIDIA** | 641 Mo |
| Qwen3-4B-Instruct-2507 pour le résumé contextuel | **Paramètres → Modèles → Résumé contextualisé** | 2,50 Go |
| Qwen2.5-3B-Instruct pour le résumé local | **Paramètres → Modèles → Résumé local** | 2,10 Go |
| Identification des voix avec pyannote et CAM++ | **Paramètres → Dépendances → Identification des voix** | 36 Mo |
| M2M100 pour la traduction des passages | **Paramètres → Dépendances → Traduction locale** | 496 Mo |

**Calcul sur GPU avec Whisper.** Avec une carte NVIDIA et un pilote compatible CUDA 12, sélectionnez **CUDA** dans **Paramètres → Calcul**, puis **Vérifier CUDA avec ce modèle**. Le test exécute le modèle de transcription sélectionné sur la carte. Ces paramètres permettent aussi de régler les threads CPU, le plafond de RAM et la part de temps GPU. Le mode CPU fonctionne sans carte NVIDIA.

**Emplacement des téléchargements.** Dans **Paramètres → Dépendances**, choisissez le dossier des modèles et du moteur NVIDIA. Cochez **Transférer les composants déjà installés** avant de choisir le dossier pour les déplacer. Si la case est décochée, seuls les prochains téléchargements utilisent le nouvel emplacement.

**Résumé local.** Ouvrez un enregistrement déjà transcrit et cliquez sur **Générer le résumé local**. Rikai utilise les paroles dans l’ordre, avec les noms des voix et vos corrections. Si le texte tient dans le contexte du modèle, une seule lecture suffit. Pour un enregistrement plus long, le modèle prend des notes par bloc, puis rédige une synthèse commune. Les références § renvoient aux passages d’origine. Parcourez le résumé avec la même barre de défilement que la transcription. Les commandes d’édition et l’historique se trouvent au-dessus du texte. Le menu **Exporter** près du titre propose le texte simple, avec intervenants ou horodaté, les sous-titres SRT et WebVTT, Markdown et JSON.

Le moteur Windows de résumé utilise le CPU avec AVX2. Au premier usage, Rikai propose Qwen3 si aucun modèle n’est sélectionné. Si vous utilisiez déjà Qwen2.5 ou un GGUF personnel, vous pouvez garder votre sélection ou télécharger **Résumé contextualisé** dans les paramètres. Le fichier GGUF contient les poids et les métadonnées nécessaires au calcul hors ligne. [Modèle Qwen3](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) · [Version GGUF distribuée](https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF)

**Affichage.** Dans **Paramètres → Interface**, le réglage **Accélération graphique** permet de choisir le rendu sur GPU ou le rendu logiciel Windows. Le choix prend effet au redémarrage. Le calcul CUDA pour la transcription et la traduction se règle séparément dans **Calcul**.

**Langues.** L’interface suit la langue de Windows par défaut. Le réglage **Paramètres → Interface** propose Français, English, Español, Русский, 日本語 et 简体中文. La langue de transcription et la langue cible d’une traduction se choisissent séparément.

## Données et confidentialité

Par défaut, la bibliothèque SQLite, les pistes audio, les modèles téléchargés et le journal technique se trouvent sous `%LOCALAPPDATA%\Rikai`. Pour sauvegarder une bibliothèque complète, fermez Rikai, puis copiez ce dossier. Si vous avez choisi un autre emplacement pour les composants, sauvegardez également ce dossier. La désinstallation conserve ces données.

Le résumé local traite la transcription sur le PC. Si vous configurez un fournisseur de résumé distant, Rikai demande votre accord à chaque envoi. Le fournisseur reçoit le texte, les noms des intervenants et les références des passages nécessaires au compte rendu. Sa clé API est conservée dans le Gestionnaire d’identifiants Windows.

## Mises à jour

Depuis la version 0.2.1, Rikai consulte les versions publiques au démarrage sans compte GitHub. Vous pouvez désactiver la vérification automatique ou la lancer manuellement dans **Paramètres → Mises à jour**. Après confirmation, Rikai télécharge l’installeur et vérifie son empreinte SHA-256. Si vous venez de la version 0.2.0, installez une première fois la nouvelle version depuis GitHub. [Versions de Rikai](https://github.com/itsKushh/rikai/releases/latest)

## Compilation et tests

L’interface est écrite en Rust avec GPUI-CE. La capture utilise WASAPI, la bibliothèque utilise SQLite et un processus Python séparé exécute les modèles. Pour construire l’installeur, ouvrez une **Developer PowerShell x64** à la racine du dépôt avec rustup, Visual Studio Build Tools (outils C++, SDK Windows, MSBuild et pack de ciblage .NET Framework 4.8 pour WPF), uv, CMake et Inno Setup 6.

```powershell
.\scripts\build-windows.ps1
```

Le script prépare Python 3.12, exécute les tests Rust et Python, compile les exécutables et les shaders, assemble le moteur IA autonome, puis produit `dist\Rikai-Setup-x64.exe`. Le workflow Windows vérifie également l’installation dans un profil utilisateur. [Compilation et tests sur GitHub Actions](https://github.com/itsKushh/rikai/actions/workflows/windows.yml)

En développement, synchronisez le moteur Python puis lancez l’interface Rust.

```powershell
uv sync --directory ai-worker --locked --python 3.12 --extra summary
uv pip install --python ai-worker/.venv/Scripts/python.exe --no-deps --require-hashes --target ai-worker/.venv/clip-dml -r ai-worker/clip-dml.txt
cargo run --locked -p rikai
```

Le test d’isolation audio se lance sur un poste Windows avec une sortie active et Python. Après compilation, exécutez-le depuis la racine du dépôt. Il joue trois tonalités et mesure celles présentes sur chaque piste.

```powershell
py -3 tests\windows_isolation.py .\target\release\rikai-audio.exe
```

Pour publier une version, mettez à jour le numéro dans `Cargo.toml` et ajoutez ses notes sous `releases/vX.Y.Z.md`. Une fois les tests réussis sur `main`, le workflow joint l’installeur à la nouvelle version GitHub.

[Architecture et dépendances](docs/ARCHITECTURE.md) · [Protocole du moteur IA](docs/IPC.md) · [Tests audio et validation sur Windows](docs/VALIDATION.md) · [Plan du projet](docs/IMPLEMENTATION_PLAN.md)

## Licence

Le code original de Rikai est propriétaire. Vous pouvez le consulter. Sa réutilisation, sa modification et sa redistribution nécessitent l’autorisation écrite préalable du titulaire des droits, sous réserve des exceptions précisées dans la licence. Les icônes Nucleo, les polices, les bibliothèques et les modèles restent régis par leurs licences respectives. [Lire la licence en français et en anglais](LICENSE)
