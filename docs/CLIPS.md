# Clips · Cahier des charges et feuille de route

## Scénario de référence

Après un direct, le créateur colle le lien d’un extrait qu’il est autorisé à monter, ou dépose un enregistrement local. Il choisit le début et la durée. Rikai ouvre **Format** et propose un cadrage. Le créateur ajuste la webcam, lance **Montage auto**, corrige une phrase et déplace son appel à l’action sur l’image. Il exporte un MP4, éventuellement accompagné d’un SRT, pour le publier lui-même.

Le projet dure au maximum **3 minutes**. Cette limite laisse la place aux [Shorts verticaux ou carrés de trois minutes](https://support.google.com/youtube/answer/15424877). Les règles de publication, les droits et les interfaces de chaque plateforme peuvent évoluer. Les repères proposés pour les zones sûres sont indicatifs.

## Choix issus de l’étude

| Référence | Ce que le créateur cherche à gagner | Décision pour Clips |
| --- | --- | --- |
| [StreamLadder](https://www.streamladder.com/) | Passer d’un stream horizontal à une vidéo sociale sans construire un projet complexe | Format vertical initial, combinaison webcam et jeu, accès immédiat aux sous-titres |
| [OpusClip](https://www.opus.pro/) | Garder une identité reconnaissable d’une vidéo à l’autre | Préréglages de texte enregistrables, styles actifs et montage automatique réversible |
| [Premiere, transcription](https://helpx.adobe.com/premiere-pro/using/text-based-editing.html) | Retrouver un passage à partir d’une phrase | Navigation depuis le texte, corrections, horodatage et export SRT |
| [Premiere, recadrage](https://helpx.adobe.com/premiere-pro/using/auto-reframe.html) | Composer pour un autre ratio en conservant le sujet dans le cadre | Détection locale d’une webcam fixe, réglage manuel des deux zones et animation des positions. Le suivi d’un sujet mobile reste à venir |
| [After Effects, variation de vitesse](https://helpx.adobe.com/after-effects/using/speed.html) | Contrôler le départ et le freinage d’un mouvement | Images clés par propriété, courbe de progression, poignées de Bézier, maintien et interpolation linéaire |
| [Shotcut](https://www.shotcut.org/features/) | Manipuler des pistes et repérer un silence à la forme d’onde | Règle en images, aimantation, poignées de coupe et pistes superposées |
| [Remotion, interpolation](https://www.remotion.dev/docs/interpolate) | Retrouver le même mouvement à un instant donné, y compris au rendu | Calcul à partir du numéro d’image, composition commune à la lecture et à l’export |

Ces sources documentent des méthodes de travail. Les choix sont à valider avec les créateurs. Le rendu et le système d’édition sont propres à Rikai. Les [crédits des bruitages](../ai-worker/clip_sounds/CREDITS.txt) précisent la provenance des effets sous licence CC0.

## Contrat fonctionnel de la V1

| Domaine | Comportement attendu | Comment le contrôler |
| --- | --- | --- |
| Entrée et sortie | **Modules → Clips** ouvre la fenêtre en plein écran. Le retour restaure son état précédent. L’éditeur utilise les thèmes, les langues, les icônes et les contrôles Rikai. | Essayer la navigation normale et `rikai.exe --module=clips`, avec et sans plein écran initial. Vérifier le retour depuis Paramètres. |
| Médias | Import individuel avec choix en secondes, import multiple ou dépôt de fichiers. Le premier plan entre automatiquement dans la séquence. Les suivants sont disponibles dans la bibliothèque. | Importer deux vidéos, un PNG et un WAV. Insérer la seconde vidéo à la souris puis annuler. Vérifier que les fichiers d’origine sont inchangés. |
| Liens | Confirmer ses droits, indiquer l’adresse HTTPS et la plage. Pour un direct accessible, commencer à zéro et capturer les prochaines secondes disponibles. | Vérifier clip, VOD, live, refus, réseau interrompu et annulation. Aucun lien signé ne doit figurer dans le projet. |
| Montage | Une piste principale continue, plusieurs calques et pistes sonores, navigation image par image à 30 i/s, déplacement, scission, duplication, suppression avec fermeture du trou, repères, zoom et hauteur de timeline. | Avancer à une coupe et comparer les deux images adjacentes. Déplacer un son puis raccourcir un plan antérieur. |
| Cadrage | Formats 9:16, 4:5, 1:1 et 16:9. Plein cadre, image entière sur fond flouté ou webcam et jeu prélevés dans le même plan. Panoramique, zoom, lumière, contraste et saturation. | Choisir le mode double, déplacer chaque zone séparément puis vérifier l’export. |
| Montage auto | Transcrire les sources sans texte si un modèle est installé, détecter les pauses, resserrer les pistes et appliquer un léger zoom aux plans suffisamment longs dont le zoom est libre. L’ensemble est annulable en une fois. | Comparer la durée et les mots avant et après. Vérifier qu’un plan sans piste audio reste intact. |
| Parole | Transcription locale avec horodatage des mots. Lignes éditables, ajout manuel, import et export SRT. Les temps sont conservés par média source et projet. | Réutiliser la même source, accélérer un plan et couper au milieu d’une phrase. Contrôler les lignes du SRT exporté. |
| Typographie | Mode automatique selon la densité de lecture et les mots isolés, surbrillance, karaoké, variantes sobres, fond réglable, police, couleur, taille, casse et styles réutilisables. | Créer un style et le rappeler dans un autre projet. Vérifier le mode clair, le français et les textes longs. |
| Calques | Images, textes et quatre modèles de widgets éditables. Sélection, déplacement et redimensionnement dans l’aperçu. Ordre des calques, apparition, sortie, pulsation ou rendu statique. | Superposer deux textes, changer leur ordre, tourner puis redimensionner le calque supérieur. |
| Mouvement | Clés de position, échelle, rotation des calques, opacité, colorimétrie, hauteur de webcam et volume. Interpolation par intervalle. Entrées de plan en fondu, zoom ou iris. | Déplacer une clé dans la timeline, tirer les deux poignées et vérifier la valeur avant et après une scission. |
| Son | Préécoute, recherche, catégories, 152 bruitages et quatre jingles originaux hors ligne. Import de sons personnels. Gains de piste et général, normalisation de crête, fondus et atténuation sous les lignes de sous-titres. | Tester une piste muette, un son chevauchant une coupe, une reprise en milieu de fondu et un export avec deux couches sonores. |
| Projets | Sauvegarde locale automatique, nouveau projet, renommage, réouverture et suppression confirmée. Limite de 60 annulations en mémoire. Suppression refusée pour un média utilisé. | Recharger la vue après l’indication Enregistré. Comparer les temps, les clés, les styles et les sources. |
| Livraison | MP4 H.264, audio AAC stéréo 48 kHz, 30 i/s, petit côté 720 ou 1 080 px. SRT séparé facultatif. | Décoder le fichier, contrôler les images et le son. Annuler un second rendu et vérifier l’absence de MP4 partiel. |

## Utilisation

### De la source au premier montage

1. **Importer** accepte les vidéos MP4, MOV, WebM, MKV et M4V, les sons WAV, MP3, OGG, FLAC, M4A et AAC et les images PNG, JPEG et WebP. La compatibilité dépend aussi du codec. Pour choisir une plage, importer une seule vidéo à la fois. Les imports groupés commencent au début. Limites de 2 Gio par fichier et 32 Mio pour une image, 16 mégapixels pour une image et environ 8,3 mégapixels pour une vidéo.
2. **Lien** accepte les liens publics compatibles Twitch, YouTube et Kick. L’import dépend des formats proposés et de la disponibilité de la plateforme. Laisser le début à zéro pour un direct. Le début d’un clip YouTube est relatif à sa section lorsqu’elle est fournie. En cas de refus, utiliser une copie locale obtenue légalement, par exemple son propre enregistrement OBS.
3. **Format** s’ouvre pour la vidéo ajoutée. Comparez les huit vignettes du plan. En présence d’une webcam fixe repérée au bord de l’image, le premier cadrage place la webcam en haut et le jeu en bas. Sinon, le plan s’ouvre en plein cadre. Le fond flouté permet de garder la totalité de la prise d’origine. Un import qui ferait dépasser trois minutes reste disponible dans **Médias**.
4. Examinez la source au centre et le résultat à droite. En **Plein cadre**, seul le cadre bleu du gameplay apparaît. **Caméra en haut** ajoute le cadre orange de la facecam. Le bouton **Détection auto** relance l’analyse locale sur un ancien import. Si le détecteur ne trouve aucune webcam, le cadrage reste intact. Le bouton de réinitialisation agit sur la zone sélectionnée. Les réglages de transformation restent accessibles via **Propriétés**.
   - Déplacez un cadre ou tirez ses poignées. **Maj + glisser** redessine la zone active et la molette change sa taille. Le rapport du cadre correspond à l’espace qu’il occupe dans la composition.
   - Le **Magnétisme** de Format se règle indépendamment de celui de la timeline. Il aide à aligner les bords, les centres, la webcam détectée et les deux zones. Maintenez **Alt** pour le suspendre pendant un geste. Après un clic sur la source, les flèches déplacent la sélection d’un pixel et **Maj + flèche** de dix pixels.
   - Les coupes, les calques et les sous-titres sont conservés en changeant de disposition. Une fois la vidéo découpée, vous pouvez appliquer un même cadrage aux autres plans de la source.
5. **Séquence** donne accès aux seuils de détection. Les réglages initiaux sont −38 dB, 450 ms de pause et 100 ms de garde à chaque bout. **Silences** annonce le nombre de coupes et la durée supprimée. Les crêtes sont mesurées toutes les 20 ms sur le son d’origine. Un fond sonore continu peut masquer les pauses.
6. **Montage auto** combine coupes, zoom et sous-titres. Pour la parole, choisir un modèle de transcription Whisper, Parakeet, Cohere ou Qwen3-ASR dans **Paramètres → Modèles**. Clips utilise son dossier local sur CPU et ne lance aucun téléchargement de modèle. Si un modèle ONNX ne peut pas dater les mots, Clips conserve la phrase avec les bornes du passage parlé. Sans modèle, les coupes, les zooms, l’import SRT et la saisie manuelle restent disponibles.
7. Pour disposer un élément, le sélectionner dans l’aperçu et le déplacer. Tirer le point blanc pour redimensionner un calque. La molette agit sur le zoom, **Maj** affine le réglage. Cliquer dans la zone à ajuster. En **Incrustation**, **Caméra à gauche** et **Caméra à droite**, le jeu occupe toute la scène. Les deux dispositions latérales superposent une webcam plus grande (55 % de la largeur par défaut contre 43 % en incrustation). Chaque disposition mémorise sa position et sa taille. Faire glisser la webcam sur l’image ou maintenir **Alt** pour déplacer le contenu de son cadre. Les repères de sécurité et les poignées de sélection sont exclus de la vidéo.

### Choisir le processeur ou le GPU

Utiliser **Paramètres → Calcul → Transcription et exports Clips**. Le choix reste commun à toute l’application. Les nouveaux aperçus et exports le prennent en compte sans redémarrage. Un export en cours conserve ses réglages de départ. Le réglage **Accélération graphique** de l’interface concerne les fenêtres.

| Choix global | Upscale | MP4 H.264 |
| --- | --- | --- |
| CPU | ONNX Runtime sur CPU | libx264 |
| CUDA | DirectML sur la carte NVIDIA sous Windows | NVENC haute qualité, entrée RGBA ou NV12 selon le pilote |
| CUDA avec **Exiger le calcul sur GPU** | Échec explicite si le modèle activé ne peut pas tourner sur GPU | Échec explicite si NVENC est indisponible |

- Le service Windows de Clips embarque sa propre version de [DirectML pour ONNX Runtime](https://pypi.org/project/onnxruntime-directml/1.24.4/). Une carte NVIDIA compatible et son pilote sont nécessaires. Le téléchargement proposé pour Whisper CUDA est indépendant. Sur un portable hybride, Clips recherche l’adaptateur NVIDIA via DXGI. Le temps de calcul GPU règle les pauses entre portions de l’image traitées par l’IA. NVENC utilise un moteur vidéo dédié. La composition, les transferts, certains filtres, l’audio et le multiplexage utilisent encore le CPU.
- Sans exigence GPU, une indisponibilité de l’un des deux moteurs entraîne un **Relais CPU** pour cette étape. En cas d’échec de l’IA en milieu d’image, toute la zone est recalculée. Si NVENC tombe en panne en cours de fichier, le rendu recommence une seule fois depuis la première image sur l’encodeur logiciel. La progression et le récapitulatif distinguent l’encodeur H.264 et le moteur IA réellement utilisés.
- Pour une facecam, commencer avec **Real-ESRGAN General**, précision **Équilibrée**, intensité **75 %**, netteté **6 %**, réduction du bruit **0 %** et **Préserver les couleurs source**. Ces valeurs s’appliquent aux nouvelles configurations. Sur un projet déjà réglé, le nouvel interrupteur est facultatif. Il corrige les écarts locaux de couleur et de luminance par rapport aux pixels d’entrée et limite les halos de netteté. Les détails reconstitués peuvent être inexacts. Comparer plusieurs images sur les yeux, les contours et les textes du jeu.

### Améliorer une zone avec Upscale IA

Dans **Format**, sélectionner la facecam ou le gameplay et cliquer sur l’icône de cerveau. Le panneau **Upscale IA** est aussi disponible dans les propriétés du plan ou d’une image importée. Chaque zone a ses propres réglages. L’effet est désactivé à la création. Commencer par la petite caméra, où les défauts de compression sont les plus visibles.

1. Choisir le modèle et confirmer **Télécharger et activer** au premier usage. Les graphes ONNX viennent des révisions Hugging Face indiquées ci-dessous. Rikai contrôle leur taille et leur empreinte SHA-256 avant installation dans `modeles/upscale`. Les images restent sur le poste.
2. Ajuster la précision (résolution de travail), l’intensité du mélange avec la source, la netteté et la réduction du bruit. Activer **Comparer avant / après** et déplacer la séparation. Glisser dans la loupe 1:1 pour inspecter les détails.
3. Arrêter la lecture sur une image pour calculer l’aperçu. En lecture, l’éditeur utilise la source pour garder une timeline réactive. L’export recalcule chaque zone activée avant de la composer avec les textes et le reste de l’image. Les guides et la séparation restent dans l’éditeur. Les multiplicateurs s’appliquent à l’entrée du réseau. Le MP4 final conserve la définition choisie, 720p ou 1080p.

| Modèle et révision | Taille | Usage conseillé | Temps indicatif par image |
| --- | ---: | --- | ---: |
| [Real-ESRGAN General ×4](https://huggingface.co/CoderViking/realesr-general-x4v3-onnx/tree/c6a971706797c7502945a2b4c4274fce4900d4ab) | 4,87 Mo | Première sélection, caméra et vidéo de stream | 0,89 s |
| [ESPCN ×3](https://huggingface.co/onnxmodelzoo/super-resolution-10/tree/395472c4b6b92f788357237983d83fd913cfe7e3) | 0,24 Mo | Calcul rapide sur la luminance | 0,11 s |
| [Real-ESRGAN AnimeVideo ×4](https://huggingface.co/Tomoali/realesr-animevideov3-onnx/tree/903f497f80951d432ca187d50d4df7ccddf822bb) | 2,49 Mo | Jeux stylisés, illustrations, contours | 0,45 s |
| [Real-ESRGAN x4plus](https://huggingface.co/bukuroo/RealESRGAN-ONNX/tree/e45e9be5844c286aefee70aeabf99917cef1c9f2) | 67,16 Mo | Détails fins sur de très courtes séquences | 10,70 s |

Mesures indicatives du moteur seul sous Linux sur CPU, quatre threads, après un premier passage, pour une zone synthétique de 254 × 137 pixels. Le temps varie selon le processeur, la taille et le nombre de tuiles. Ces chiffres excluent le décodage vidéo, la composition et l’encodage. Le traitement indépendant de chaque image peut accentuer les artefacts ou produire du scintillement. Vérifier plusieurs images avant de lancer un export long. Sources des modèles d’origine [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) et [ONNX Model Zoo](https://github.com/onnx/models/tree/main/validated/vision/super_resolution/sub_pixel_cnn_2016).

### Calques et fondus

- Glisser un texte, une vignette de widget ou une image sur la scène. L’aperçu montre le placement avant le dépôt. On peut aussi reprendre un calque existant. **Échap** annule le geste.
- Double-cliquer sur le texte dans l’aperçu pour l’éditer en place. **Entrée** valide, **Maj + Entrée** ajoute une ligne et **Échap** annule. Les textes, widgets et images ont des animations d’entrée et de sortie indépendantes. Régler la durée en images et l’amplitude des mouvements dans **Propriétés**.
- Sur la timeline, saisir un coin supérieur du plan vidéo, du son ou du calque. Tirer vers l’intérieur pour allonger le fondu, vers le haut pour réduire son intensité et vers le bas pour l’accentuer. Pour un élément très court, zoomer ou passer par **Propriétés → Fondus**. Le fondu d’une vidéo agit à la fois sur son opacité et son volume. Les sons et calques superposés conservent leurs propres réglages.
- Dans **Sous-titres**, **Transcrire** lance la reconnaissance locale. Le bouton **SRT** reste à sa droite.

### Gagner du temps au montage

- Sur le plan vidéo, un clic droit ouvre un menu avec deux temps distincts. **Couper ici** utilise la position du pointeur. **Couper à la tête de lecture** utilise le curseur rouge. Les calques, sous-titres et médias disposent de leurs propres actions.
- En bas à gauche de l’aperçu, le volume et la sourdine agissent sur le plan courant, y compris à l’export. Les raccourcis de coupe, de repère et d’ajout de sous-titre se replient selon la place disponible.
- Dans **Sous-titres**, cliquer sur l’heure pour rejoindre la phrase et sur le chronomètre pour régler son début et sa fin.
- Dans **Sons**, chercher par nom en français ou en anglais, par exemple « grillons » ou « scratch ». « Mème » regroupe les réactions. L’icône de lecture lance la préécoute et le bouton **+** ajoute le son à la tête de lecture.

### Animer une propriété

Sélectionner un élément et cliquer sur le losange de la propriété au premier instant. Déplacer la tête de lecture, puis modifier la valeur. Rikai crée la clé suivante. Revenir à la clé de départ pour régler la courbe de l’intervalle sortant. **Bézier** donne deux poignées. L’abscisse représente le temps, l’ordonnée la progression de la valeur. La pente correspond à la vitesse de variation. Glisser le losange de la timeline pour déplacer une clé entre ses voisines. Un clic sur le losange actif de l’inspecteur efface la clé.

La vitesse de lecture est constante par plan, de 0,25× à 3×. Scinder le plan pour créer des vitesses successives. La hauteur du son suit la vitesse. Les courbes de propriétés agissent indépendamment de cette vitesse.

### Raccourcis

| Geste | Action |
| --- | --- |
| Espace, ← et → | Lecture ou pause, image précédente ou suivante |
| Début et Fin du clavier | Première et dernière image |
| Boutons Début et Fin de la timeline | Retirer ce qui précède ou suit la tête dans le plan courant |
| S, Suppr | Scinder, supprimer la sélection |
| M | Poser ou retirer un repère |
| +, − ou Ctrl et molette sur les pistes | Zoom temporel autour de la tête |
| Ctrl+Z, Ctrl+Maj+Z ou Ctrl+Y | Annuler, rétablir |
| Ctrl+S | Sauvegarder le projet |
| Échap | Fermer le menu ou la vue agrandie, annuler un traitement dans sa modale |

## Architecture et contraintes

- L’hôte Rust GPUI conserve la navigation native et installe une WebView2 dédiée. Le service Python `--clip-service` utilise une adresse de bouclage à port aléatoire et un jeton par lancement. Les écritures vérifient l’origine et un en-tête spécifique. La fermeture du canal parent arrête le service. Les réglages du modèle sont transmis sur ce canal.
- Le stockage de travail est sous `%LOCALAPPDATA%\Rikai\clips`. Une copie de montage H.264 à cadence fixe, une vignette et le son stéréo éventuel sont conservés avec les métadonnées. Le fichier `session.json` contient les projets, styles et mots transcrits en clair. Un fichier importé utilise du disque jusqu’à son retrait de la bibliothèque. Les exports vont dans `%USERPROFILE%\Videos\Rikai`.
- Les fichiers et les transcriptions restent sur le poste. L’import par lien contacte la plateforme et ses serveurs de distribution via [yt-dlp](https://github.com/yt-dlp/yt-dlp) et PyAV. Pas de cookies du navigateur, de saisie d’identifiants ni de traitement DRM. Consulter les [conditions YouTube](https://developers.google.com/youtube/terms/developer-policies) et les [conditions de téléchargement Twitch](https://dev.twitch.tv/docs/api/reference/#get-clips-download). Un lien visible dans le navigateur ne garantit ni le droit d’importer ni un flux exploitable.
- `engine.js` travaille en images entières. À 30 i/s, une image correspond à 1 600 échantillons par canal. Les vidéos de cadence différente sont converties à l’import. La navigation image par image porte donc sur la séquence normalisée. Les mots sont rattachés au média source et reprojetés après montage. Modifier une ligne affecte toutes les occurrences du média dans ce projet et remplace son alignement mot à mot par une estimation.
- `clip_camera.py` utilise [YuNet](../ai-worker/clip_models/README.md) sur le processeur. Il examine jusqu’à neuf images et des portions de ces images à plus haute résolution. Le moteur regroupe les visages fixes, compare les quatre bords de chaque rectangle candidat et cherche les éléments graphiques fixes adjacents à la caméra. Le média conserve les coordonnées normalisées, sans descripteur d’identité. Une webcam masquée, animée ou très petite peut échapper à la détection. Un visage dans le jeu peut aussi la déclencher. Les pixels cachés par une webcam déjà incrustée ne peuvent pas être reconstruits.
- `framing.js` adapte le cadre du jeu au rapport de chaque disposition en privilégiant la visée centrale et en écartant la webcam et les bandeaux proches. Le mode **Fond flouté** conserve la prise entière. `crop-editor.js` utilise la projection du rendu pour montrer les zones réellement visibles. Les guides sont dessinés exclusivement dans la vue source. Les projets antérieurs gardent leur cadrage jusqu’à une nouvelle détection manuelle.
- `render.js` compose une image sur Canvas 2D et planifie le son avec Web Audio. La lecture se cale sur l’horloge audio. Le rendu transmet les pixels RGBA au service local sans compression intermédiaire et mélange le PCM hors ligne. Pendant l’encodage d’une image, l’éditeur prépare la suivante. Une seule image est en transit. PyAV finalise puis renomme le fichier temporaire. L’aperçu travaille à 720 px sur le petit côté. Le rendu 1 080 px redessine les textes à la taille cible. Les codecs et le rééchantillonnage introduisent de faibles différences.
- La bibliothèque charge les vignettes à la demande. Les buffers audio sont réutilisés pour les sources actives. Une longue séquence riche en effets peut utiliser plusieurs centaines de Mo. L’export CPU peut prendre plus de temps que la durée du montage. Une fermeture forcée peut laisser un fichier temporaire. Conserver assez de place pour les copies et l’export.

## Vérification reproductible

Depuis la racine du dépôt sous Linux, après installation des dépendances du worker, de Playwright, de Chromium et de la commande FFmpeg pour la mire de test.

```bash
node --test tests/clips.cjs
ai-worker/.venv/bin/python -m unittest discover -s ai-worker/tests -p 'test_clip*.py' -v
PYTHONPATH=ai-worker/.venv/lib/python3.12/site-packages CHROMIUM_PATH=/usr/bin/chromium python scripts/test-clip-studio.py
```

Le test Chromium produit un signal et une mire synthétiques. Il vérifie notamment les quatre ratios, les huit dispositions, les deux modes de coupe, le montage automatique, la manipulation directe, les courbes, les exports MP4 et SRT, l’annulation, le rechargement et la disposition dans les six langues. L’écart moyen absolu de l’image témoin à 720p doit rester inférieur à 7 sur 255. Les tests réseau et de transcription remplacent la réponse distante et le moteur de reconnaissance par des données contrôlées. Le test d’export 1080p utilise une réponse d’upscale synthétique pour isoler la zone modifiée et vérifier l’absence des guides de comparaison dans le fichier. La compilation Windows teste aussi le démarrage du worker empaqueté.

### Vérifier l’accélération vidéo sous Windows

1. Sur une carte NVIDIA compatible, exporter les mêmes 30 images en 720p et 1080p avec **CPU**, puis **CUDA** avec le GPU exigé. Vérifier le nombre d’images, la synchronisation et le résultat H.264. Contrôler l’activité « Video Encode » de la carte NVIDIA et la mention **NVENC** dans Clips.
2. Activer General sur la caméra seule, puis ESPCN sur le jeu également. Vérifier l’apparition de **DirectML** en pause et pendant l’export. Comparer la couleur de la peau, le texte du HUD et le mouvement à la source. Vérifier que la séparation de la loupe reste absente du MP4.
3. Vérifier le retour sur CPU sans fermer l’éditeur. Sur un poste sans GPU compatible, essayer le mode obligatoire puis le relais autorisé. Annuler un export long et vérifier qu’aucun fichier partiel n’est publié.

Les essais Linux sans GPU ne mesurent pas la vitesse de DirectML ou de NVENC. Sur une séquence de test de 30 images avec incrustation gauche, sans upscale, les moyennes de deux exports Chromium CPU par définition sont passées de 5,31 à 3,00 s en 720p et de 7,36 à 4,99 s en 1080p par rapport à `5bbea6a`. Ces mesures courtes incluent la composition et l’encodage, hors import. Elles dépendent fortement de la configuration.

Sur une zone test de 461 × 238 pixels, avec General ×4 et netteté à 6 %, l’erreur absolue moyenne par canal RVB après réduction à la taille initiale est passée de 2,69 à 0,77 sur 255 en activant **Préserver les couleurs source**. La mesure porte sur les blocs de 4 × 4 pixels du modèle avant mélange. Elle évalue les couleurs de cette seule image. Elle ne mesure ni les détails réels manquants ni la stabilité temporelle.

## Feuille de route

| Étape | Livrable | Critère de sortie |
| --- | --- | --- |
| V1 · socle réalisé | Import, montage court, synchronisation, composition, projets et exports locaux | Suites du moteur, navigateur et contrôle de types Windows |
| V1 · recette sur poste Windows à effectuer | Exécuter l’installeur de test, importer des liens autorisés, transcrire de la parole réelle et tester les profils graphiques | Plein écran et retour sans perte de focus, clip et VOD exploitables ou message de refus, tests avec et sans modèle, export complet de 3 min, mesure CPU/RAM/disque sur deux configurations et contrôle de la synchro aux deux extrémités |
| V1.1 · fiabilité | Diagnostic détaillé des liens, récupération après fermeture forcée, gestion de l’espace et optimisation des rendus | Reprise après interruption, médias manquants signalés, comparaison des temps et de la mémoire avec la V1 |
| V1.2 · montage assisté | Détection vocale des pauses sous fond sonore, recadrage avec suivi du sujet et suggestions de coupes à valider | Contrôle plan par plan, désactivation possible et annulation complète |
| V1.3 · mouvement et audio | Remappage temporel continu, conservation de la hauteur de voix, transitions entre deux plans, mixage avec mesure de sonie | Mesurer l’alignement image, mots et son sur des changements successifs de vitesse |
| V1.4 · production | Modèles complets de séquence, variantes de formats, file d’exports et optimisation des transferts GPU | Comparaison visuelle des rendus, annulation et échec isolés par export |

Les étapes après la recette V1 sont des propositions. La publication sur les réseaux, la recherche d’un moment fort dans plusieurs heures de direct et le stockage distant restent hors du périmètre actuel.
