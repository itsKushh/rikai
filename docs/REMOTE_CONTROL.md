# Contrôle à distance · Rikai 0.16.0

Sur le PC, ouvrez **Paramètres → Mises à jour → Vérifier maintenant**. Si votre version est antérieure à 0.16.0, choisissez **Mettre à jour**, puis **Redémarrer Rikai**. Installez séparément l’APK de test sur un téléphone Android 10 ou plus récent. Le contrôle à distance reste désactivé à chaque démarrage de Rikai.

## Premier essai

1. Placez les deux appareils sur le même réseau privé de confiance. Ouvrez **Modules → Contrôle à distance**. En présence de plusieurs cartes réseau, choisissez l'adresse IPv4 du Wi-Fi ou de l'Ethernet concerné. N'utilisez pas une interface de VPN ou de machine virtuelle.
2. Repérez le raccourci d'urgence, **Ctrl + Alt + F11** par défaut. On peut choisir F8 à F11 avant l'activation. Cliquez sur **Activer**. Si Windows demande une autorisation réseau, limitez-la à votre profil privé. Rikai ne crée aucune règle du pare-feu, aucune redirection de port et aucun service système.
3. Vérifiez la liste **Écrans** avant de présenter le QR. Seul le principal est coché au premier démarrage. Toute modification de la topologie pendant le fonctionnement coupe la session et désélectionne les écrans. Vérifiez la sélection avant de vous reconnecter.
4. Sur le téléphone, saisissez son nom et choisissez **Scanner le QR code**. Le QR reste valide 90 secondes au maximum. **Connexion manuelle** permet de saisir l'IPv4 du PC, les 24 caractères hexadécimaux de l'empreinte affichée et les 12 caractères du code temporaire. Recopiez les deux valeurs directement depuis votre PC. Gardez le QR et le code confidentiels.
5. Sur le PC, vérifiez que le nom et la plateforme correspondent à votre demande. Décochez les droits inutiles avant toute connexion. Cliquez sur **Associer**, vérifiez les droits affichés puis choisissez **Autoriser** dans la confirmation de Rikai. Refusez toute demande inattendue. La confirmation expire au bout de 45 secondes ou à la fin de validité du code. Un refus consomme le code. **Nouvel appairage** en génère un autre.
6. Les quatre droits sont précochés lors de la première demande. Pour les modifier plus tard, utilisez **Interrompre la session** sur le PC. Décochez ensuite les droits concernés, cliquez sur **Autoriser** pour lever le blocage temporaire et reconnectez le téléphone. **Révoquer** efface l'association du PC après confirmation. Sur mobile, **Déconnecter** puis **Oublier cet ordinateur** efface le secret local.

**Arrêt immédiat.** Le bouton dans l'en-tête coupe la connexion et empêche le même téléphone de revenir tant que le blocage reste en vigueur. Le raccourci global arrête tout le service. Un redémarrage du service efface les blocages temporaires et conserve les révocations. En cas de perte du téléphone, révoquez-le sur le PC. Le verrouillage Windows ou l'accès à un bureau protégé interrompt le contrôle. Le service reste soumis aux droits du processus Rikai.

| Droit | Effet |
|---|---|
| Écrans | Métadonnées et images des moniteurs autorisés. |
| Souris | Pavé, cinq boutons et défilement. Le pointage sur l'image nécessite aussi le droit Écrans. |
| Clavier | Texte UTF-16, touches et combinaisons. |
| Multimédia | Lecture/pause, pistes, volume de la sortie Windows par défaut et sourdine. |

Les filtres d'écran limitent la **diffusion des images**. Une souris relative ou un clavier autorisé agit sur le bureau interactif de l'utilisateur, y compris les applications sur d'autres moniteurs. Un appareil disposant des droits d'entrée doit être digne de confiance.

## Utilisation

- **Écrans** ouvre le moniteur prioritaire en plein écran, ou le principal parmi les moniteurs autorisés. **Remplir** adapte le bureau au téléphone sans déformation et peut couper les bords. Faites glisser l’image pour les atteindre. **Écran entier** montre le bureau en entier, avec des marges si nécessaire. Le téléphone mémorise ce choix.
- **Barre flottante** — Le premier bouton alterne entre les deux cadrages sur un écran individuel. En portrait, le bouton de rotation passe en paysage même si le téléphone est verrouillé en portrait. Touchez-le à nouveau pour revenir à la rotation automatique. Faites glisser la barre vers le haut ou le bas pour dégager une zone du bureau.
- **Commandes** ouvre le volet latéral. Choisissez un autre moniteur, **Tous** pour la mosaïque, les boutons de souris, les commandes multimédias ou un autre onglet. Touchez la croix ou la zone assombrie pour fermer le volet.
- **Gestes** — Touchez l’image pour cliquer. Un appui long commence un glisser-déposer. Pincez pour zoomer, puis déplacez la vue d’un doigt. Les marges sont ignorées.
- **Pavé tactile** déplace le curseur sans solliciter la vidéo par défaut. Un doigt clique, deux font un clic droit et trois un clic central. Deux doigts en mouvement font défiler horizontalement et verticalement. Les boutons peuvent rester enfoncés. La vue avec vidéo se règle dans les préférences.
- **Clavier** utilise la méthode de saisie du téléphone. Validez le texte avec **Envoyer**. Un champ vide envoie Entrée. Les modificateurs restent actifs jusqu'à désélection, annulation ou changement de vue. Les favoris sont des combinaisons séparées par des virgules, par exemple `Ctrl+C, Win+Shift+S`. La saisie se fait par blocs. Les raccourcis utilisent les codes de touches Windows.
- **Paramètres** conserve sur le téléphone la sensibilité, le défilement, la précision, les gestes, les raccourcis, le dernier onglet, la disposition, le moniteur prioritaire, la reconnexion, les vibrations et la veille. Les profils et plafonds vidéo, le choix des moniteurs et le raccourci global sont stockés côté PC dans les préférences SQLite.

Si le PC reste introuvable, contrôlez son IPv4, le profil du pare-feu, le port TCP 43827 et l'isolation des clients Wi-Fi. La découverte Bonjour/mDNS est facultative. Une reconnexion essaie la nouvelle adresse découverte avec la même empreinte. Si l'adresse sur laquelle le PC écoutait a changé, désactivez et réactivez le service sur la bonne interface. Un conflit de raccourci ou de port empêche le démarrage. En cas de latence élevée, essayez **Économie**, un seul écran ou le pavé sans vidéo.

## Construire et installer

### Windows x64

Les prérequis, la version de Rust et les scripts de [compilation Windows](../README.md#compilation-et-tests) du dépôt restent applicables. Depuis Developer PowerShell x64, dans cette branche, utilisez les commandes suivantes selon le besoin.

```powershell
cargo test --locked --workspace
cargo run --locked -p rikai
.\scripts\build-windows.ps1
```

Le script complet produit `dist\Rikai-Setup-x64.exe`. Le workflow Windows peut aussi compiler la branche par déclenchement manuel. La publication reste réservée à main. Ne distribuez aucune compilation qui omet les shaders DXBC.

### Android 10 ou plus récent

Pour installer l'APK de test, transférez-le sur le téléphone et ouvrez-le avec le gestionnaire de paquets, ou utilisez `adb install -r mobile/build/Rikai-test.apk`. Si une autre signature de test est déjà installée, sauvegardez ce qui doit l'être avant de désinstaller cette ancienne application. La caméra est facultative. Utilisez une version à jour d'Android System WebView.

La compilation utilise Bash, Node 22 ou ultérieur, npm, zip, JDK 21, les outils SDK Android et `ANDROID_HOME`. Depuis la racine du dépôt, après installation des SDK sous leurs conditions respectives, exécutez les commandes suivantes.

```sh
sdkmanager "platforms;android-35" "build-tools;35.0.0"
bash mobile/android/build.sh
```

Le script prépare les ressources communes, compile avec javac et D8, assemble l'APK avec aapt2, aligne et vérifie la signature avec apksigner. La clé de développement locale dans `mobile/build/` est exclue de Git et ne doit jamais servir à une publication.

### iOS 16 ou plus récent

Sur macOS avec Xcode, préparez les ressources une fois et après chaque modification de l'interface ou des traductions.

```sh
cd mobile
npm ci --ignore-scripts
npm run assets
open ios/Rikai.xcodeproj
```

Sélectionnez la cible Rikai, renseignez votre équipe de signature et au besoin un identifiant unique. Sélectionnez votre iPhone, puis lancez Run. Autorisez le réseau local et, pour le QR, la caméra. Le workflow `companion.yml` comprend aussi une compilation sans signature pour le simulateur. Celle-ci ne teste pas la caméra d'un iPhone.

## Architecture et choix

Le dépôt de départ à la révision `b57e6a3` ne contenait aucun AGENTS.md. L'audit a porté sur le workspace, les documents d'architecture, le protocole du worker, les scripts, le packaging, les pages et les éditeurs intégrés. Les choix suivants découlent du code existant.

- `Page::Remote`, `Desk`, `module_cards`, la barre de navigation et le fil d'Ariane enregistrent la page dans la fenêtre GPUI. Le panneau natif utilise `Palette`, les boutons, les cases, les champs, les curseurs Budget, les confirmations, les notifications et le défilement existants. La boucle `Desk::tick` lit un instantané. Le panneau ne s'occupe pas des sockets.
- `crates/remote` est une bibliothèque Rust liée à Rikai. `host` détient les associations et la durée de vie du service. `transport` traite les connexions, `protocol` valide les commandes, `platform` contient les appels Win32 et `video` ordonnance la capture à la demande. Les threads et canaux bornés suivent le modèle des services de Rikai. Aucune dépendance du worker Python ou de Spotify ne sert au contrôle. Les ports de Spotify, de l'éditeur et du worker restent inchangés.
- Les éditeurs Spotify et Tournois séparent leurs surfaces intégrées des opérations natives. Le compagnon suit le même principe avec WebView et WKWebView intégrés, des fichiers locaux, le CSS de Tournois, Inter, les SVG Nucleo et un sous-ensemble des six langues de `assets/locales.json`. Le code commun de `mobile/web` gère les gestes et l'affichage. Java et Swift s'occupent de TLS, du coffre système, de la découverte et du cycle de vie. Le contrat JSON est commun. Le client ne requiert ni runtime Rust mobile, ni serveur web, ni compte. Node sert uniquement à préparer les fichiers et à tester.
- Windows utilise les coordonnées physiques de `EnumDisplaySettingsW`, le DPI effectif et l'orientation. Le téléphone teste les limites de l'image transformée, enlève les marges et normalise chaque axe. Rust applique `origine + round(fraction × (dimension − 1))`. La rotation est déjà appliquée dans les pixels du bureau. Le pointage absolu utilise `SetPhysicalCursorPos`. Les autres entrées utilisent `SendInput`. Le curseur dessiné dans le flux peut différer du pointeur physique pour les curseurs personnalisés.
- Le flux livré utilise GDI, une DIB BGRA en mémoire et JPEG logiciel. Un thread séparé prend une image sur demande, avec un travail en attente au maximum. Les images identiques sont écartées. La vue globale parcourt les écrans et plafonne la largeur à 800 px par écran. Le profil automatique réduit les paramètres lorsque le dernier aller-retour ou un blocage de l’envoi dépasse 100 ms. Le débit est une cible régulée par l'espacement des images. L'encodeur et la capture cessent sur désabonnement. Les valeurs de cadence sont des plafonds pour l'ensemble des écrans.
- Windows Graphics Capture offre des surfaces D3D11 et la capture par moniteur. DXGI Desktop Duplication permet d'exploiter les rectangles modifiés et le pointeur mais requiert une gestion par sortie, rotation, carte graphique et perte d'accès. Une voie H.264 basse latence via Media Foundation demanderait de qualifier les encodeurs matériels disponibles sur chaque pilote, dont NVENC, Quick Sync ou AMF, et le décodage mobile. WebRTC permettrait d'ajouter la régulation de congestion et le transport média dédié au prix d'une pile supplémentaire. Ces voies n'ont pas été intégrées ou mesurées. Le serveur continue à lire les commandes pendant l’envoi non bloquant d’une grosse image. Le flux TCP reste ordonné, donc les réponses du PC peuvent arriver après l’image.

## Protocole local v1

Une seule adresse IPv4 privée est liée au port TCP 43827. Le service annonce `_rikai._tcp.local.` et un préfixe public de l'empreinte du certificat. Cette annonce aide à trouver une adresse. Seul l'épinglage du certificat authentifie le PC. Le QR contient `rikai1|IPv4|SHA256-DER-hex|code-hex`. En mode manuel, le premier contrôle porte sur les 96 premiers bits de l'empreinte. Après connexion, le mobile conserve les 256 bits. Le serveur utilise rustls avec TLS 1.3 et un certificat local rcgen. Le choix du fournisseur ring entraîne un avertissement rustls sur l'absence de prise en charge post-quantique.

Le canal transporte du JSON UTF-8 séparé par LF. Voici deux exemples schématiques, avec des valeurs factices pour les secrets.

```json
{"version":1,"codec":"jpeg","platform":"Android","name":"Téléphone","secret":"<code ou jeton>"}
{"sid":"<session>","seq":1,"command":{"op":"point","id":"<écran>","u":0.5,"v":0.5}}
```

- Le premier message annonce version et codec. Seuls v1 et JPEG sont acceptés. La réponse `connected` fournit `sid`, `rights`, `screens`, `version`, `codec` et, au premier accord seulement, un jeton aléatoire de 256 bits. Le code est consommé dès la demande valide. Une nouvelle association exige l'approbation locale. Un refus renvoie `refused`. Le PC conserve le vérificateur SHA-256, les autorisations et sa clé privée dans `remote.dpapi` protégé par DPAPI utilisateur. Le téléphone conserve l'association sous Android Keystore avec AES-GCM ou dans le Trousseau iOS. Le jeton est retiré du message avant remise à l'interface.
- Chaque session renouvelle son identifiant et sa séquence commence à 1. Ordre strict, aucune reprise de la file après reconnexion. La liste blanche des messages est dans `crates/remote/src/protocol.rs`. Les commandes sont `move`, `point`, `button`, `wheel`, `key`, `text`, `media`, `volume`, `release`, `watch`, `ready`, `ping` et `pong`. Le mobile regroupe les déplacements avant la prochaine image de l'interface et les transmet avant un clic. Les touches et boutons restés actifs sont relâchés à la fermeture du contrôleur.
- `watch` prend une liste d'identifiants d'écrans autorisés et une largeur. Une liste vide coupe le flux. Chaque événement `frame` contient `id` et `data` en JPEG Base64. Le mobile renvoie `ready` après décodage. Une erreur de capture suspend la vidéo. Un échange de contrôle toutes les deux secondes mesure le temps aller-retour. Après sept secondes sans commande ou réponse du mobile, ou si une écriture en attente ne progresse plus pendant sept secondes, le serveur coupe la session. Le tampon TLS est limité à 4 Mio. Le serveur attend qu’il soit vidé avant de traiter une nouvelle image. Un déplacement local de la vue ne redémarre pas la capture.
- Limites actuelles de 16 appareils enregistrés, une connexion en cours, 10 tentatives sur 30 secondes, 8 192 octets par ligne entrante, 600 commandes par seconde, 12 abonnements par seconde, 12 écrans et 16 touches ou boutons maintenus. Le téléphone limite les envois en attente à 96. Un dépassement de protocole peut fermer la session. Le service n'écrit ni images, ni frappes, ni secrets dans les journaux.

## Qualification

| Vérification dans cet environnement Linux | Résultat |
|---|---|
| `cargo test --locked --workspace` | 32 tests réussis, dont 10 pour le contrôle. TLS réel sur boucle locale. Entrées, stockage protégé et capture remplacés par des adaptateurs réservés aux tests. |
| `cargo build --locked -p rikai-remote --target x86_64-pc-windows-gnu` | Bibliothèque Rust Windows compilée avec MinGW. |
| `GPUI_RENDER_ALLOW_MISSING_DXBC=1 cargo check --locked --workspace --all-targets --target x86_64-pc-windows-gnu` | Contrôle de types réussi, y compris GPUI. La compilation de l'application complète sans cette variable s'arrête dans gpui_ce_render qui exige Windows pour DXBC. Aucun installeur produit. |
| `cargo test --locked -p rikai-remote sustained_remote_session -- --ignored --nocapture` | 75 images synthétiques de 2,7 Mo reçues en 196 s dans une seule session TLS locale, avec des pauses de lecture de 2,6 s. |
| `npm --prefix mobile test` | 8 tests de gestes et géométrie, dont 1 à 5 moniteurs, portrait, ultralarge, marges et zoom. Rust vérifie séparément les origines négatives et 96, 120, 144 et 192 DPI. |
| `node mobile/tests/layout.cjs` après préparation des ressources, avec Playwright et Chromium | 6 langues × 4 tailles × 4 onglets. Contrôle du débordement, du pavé, du routage vers le deuxième écran 4K, des marges, de la rotation, du déplacement de la barre et de la vue. Pont natif et images simulés. Les variables CHROMIUM et CAPTURES permettent de choisir le binaire et le dossier de captures. |
| `node tests/tournament.cjs` et tests Python du worker | Tournois réussi, 200 essais. Python a exécuté 99 tests, dont 2 ignorés, sans échec. |
| Android et iOS | APK construit et signature v3 vérifiée. Le projet Xcode se lit avec le parseur pbxproj. Les deux fichiers Swift passent l’analyse syntaxique Tree-sitter. Aucun test physique, aucune compilation Xcode, aucun workflow distant exécuté. |

### Essais restant à faire sur matériel

1. Sur Windows 10 ou 11 compatible avec Rikai, ouvrir le module à 640 × 440 puis à la taille habituelle. Vérifier les animations et le flou, les boutons, la visibilité de l'arrêt dans les autres pages et le scan du QR aux différents DPI. Tester le refus, la perte Wi-Fi, la veille, le retrait d'un droit, la révocation après redémarrage et le verrouillage pendant un clic maintenu.
2. Sur Android et iOS, essayer les autorisations caméra et réseau refusées, la saisie manuelle, la reconnexion après changement d'IP et l'ouverture du clavier avec texte japonais, accents et emoji. Chaque application mobile mémorise un seul PC. Le nom et le type d'appareil sont déclaratifs. Le choix des écrans, la souris et les frappes doivent être vérifiés ensemble avant usage avec des données sensibles.
3. Vérifier coins, centre, marges et glisser-déposer entre moniteurs réels de résolutions, orientations et DPI différents. Mesurer la latence vidéo au moyen d'un chronomètre filmé sur les deux appareils, la cadence visible, le débit, le CPU, le GPU et la mémoire pendant une heure. Comparer service désactivé, pavé seul et trois écrans. Aucun objectif de latence ou de cadence n'a été validé.
4. Rejouer la [recette Windows](VALIDATION.md) en parallèle de Spotify/OBS, Tournois, dictée, capture audio et modèles locaux. Vérifier les mises à jour et l'installation sur un profil de test. L'interface Windows réelle, les pilotes, le pare-feu, l'endurance et les performances de la RTX 4070 Ti restent à qualifier.
