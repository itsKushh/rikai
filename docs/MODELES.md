# Modèles locaux de Rikai

Revue du 1er janvier 2027, centrée sur la parole en français, les horodatages et les PC Windows x64. Le catalogue se trouve dans **Paramètres → Modèles**. Chaque téléchargement demande l’accord de l’utilisateur. Les modèles déjà sélectionnés restent actifs. On peut revenir à un profil installé sans télécharger les poids une seconde fois.

## Choisir selon le travail

| Priorité | Profil à essayer | Ce qu’il faut savoir |
| --- | --- | --- |
| Transcription française à relire | **Cohere 2** | Le moins d’erreurs sur le petit corpus français de Rikai. Prévoir 2,20 Go de stockage et du temps de calcul. |
| Direct, dictée de tournoi, faible latence | **Parakeet v3** | Reconnaissance automatique de 25 langues européennes. La langue choisie dans Rikai ne force pas le décodeur Parakeet. |
| Bon compromis sous 500 Mo | **Cohere 2 Nano** | 14 langues comme Cohere 2, dont le français. Garde les hésitations et les répétitions. |
| Langues supplémentaires, japonais, chinois, arabe | **Qwen3-ASR** | Qwen3-ASR 0.6B reconnaît 30 langues. Qwen3-ForcedAligner 0.6B est chargé à la demande pour dater les mots. L’éditeur annonce 11 langues pour l’alignement, dont le français. |
| NVIDIA CUDA, noms propres, vocabulaire métier, contexte de la réunion | **Précision Turbo** | Conserve le deuxième passage français de Whisper sur les segments incertains. Les modèles ONNX n’exploitent pas ces indices. |
| Machine très limitée | **Rapide** | Whisper base, 148 Mo. Vérifier les noms et les chiffres. |
| Résumé général avec références | **Résumé contextualisé** | Qwen3-4B-Instruct-2507 reste la proposition au premier résumé. |
| Économiser du stockage pour les résumés | **Résumé compact** | Qwen3.5 2B, 1,28 Go. Vérifier les montants, les délais et les omissions. |
| Résumé avec Qwen3.5 4B | **Résumé avancé** | 2,74 Go. Vérifier les numéros de passage, en particulier si plusieurs sujets sont proches. |

La recommandation de départ sur CPU tient compte de la mémoire disponible. Sous 6 Gio, Rikai propose Rapide. À partir de 6 Gio, il suggère Parakeet v3 en français sans vocabulaire personnalisé, et Équilibré dans les autres cas. Une carte NVIDIA détectée conserve la suggestion Précision Turbo. Une suggestion ne télécharge rien et ne change pas la sélection.

## Ce que Qwen 4 apporte

[Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) et sa [version FP8](https://huggingface.co/Qwen/Qwen4-35B-A3B-FP8) publient une architecture de génération avec vision. Leurs configurations exposent un encodeur visuel. Elles ne déclarent aucune entrée audio. Le modèle pourrait travailler sur le texte après transcription ou sur des images. Il ne fournit pas directement les mots horodatés attendus par Rikai.

La fiche de Qwen 4 indique 35 milliards de paramètres dont 3 milliards actifs, auxquels s’ajoutent 20 milliards pour les représentations de groupes de jetons et 2 milliards pour la prédiction de plusieurs jetons. Le nombre de paramètres actifs ne donne pas la taille du téléchargement. Les trois fichiers [GGUF Q4_K_M de ggml-org](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF/tree/3491e7cd686ae33d406931faf76db98fc6cb9c06) totalisent 32,90 Go, hors projection visuelle et cache. Le contexte natif annoncé d’un million de jetons ne modifie pas la limite locale de 8 192 jetons du moteur de résumé. Il n’y a pas eu de mesure d’inférence Qwen 4 sur cette machine de 16 Gio. L’intégrer demanderait de valider un moteur compatible, le chargement des fichiers fractionnés et la mémoire sur Windows.

Pour l’audio, [Qwen3-ASR](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) est le modèle spécialisé. La [variante 1.7B](https://huggingface.co/Qwen/Qwen3-ASR-1.7B) obtient de meilleurs résultats publiés en français. L’intégration choisie utilise la variante 0.6B dont l’export INT8 avec alignement a été vérifié avec le moteur embarqué. [Qwen3-Omni](https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct) accepte de l’audio, avec une architecture et un budget matériel différents.

## Catalogue vérifié sur Hugging Face

Les tailles sont décimales et incluent les fichiers distribués par Rikai. Les téléchargements ONNX et GGUF sont fixés à une révision. Rikai vérifie les tailles et empreintes des fichiers. Les liens ci-dessous distinguent l’éditeur d’origine et la conversion utilisée.

| Modèle | Distribution locale | Taille | Licence indiquée |
| --- | --- | ---: | --- |
| [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) | [ONNX INT8](https://huggingface.co/istupakov/cohere-transcribe-2.0-nano-onnx/tree/973ca64d832712b3f731cf6c3aa6e36235400fe4) | 489 Mo | Apache 2.0 |
| [Cohere Transcribe 2](https://huggingface.co/CohereLabs/cohere-transcribe-2.0) | [ONNX INT8](https://huggingface.co/istupakov/cohere-transcribe-2.0-onnx/tree/28d8b61704957708101306f367928b2f0ecd1833) | 2,20 Go | Apache 2.0 |
| [Parakeet TDT 0.6B v3 de NVIDIA](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | [Conversion ONNX INT8 par Ilya Stupakov](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/tree/14bad591109f9512ad41f964d38c55b3c5d4a67e) | 660 Mo | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Qwen3-ASR et [ForcedAligner](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B) | [ONNX INT8](https://huggingface.co/istupakov/qwen3-asr-0.6b-onnx/tree/03725e0c15add5ec3431d837ddb72394cab1e9b9) | 1,74 Go | Apache 2.0 |
| [Qwen3.5 2B](https://huggingface.co/Qwen/Qwen3.5-2B) | [GGUF Q4_K_M Unsloth](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/tree/f6d5376be1edb4d416d56da11e5397a961aca8ae) | 1,28 Go | Apache 2.0 |
| [Qwen3.5 4B](https://huggingface.co/Qwen/Qwen3.5-4B) | [GGUF Q4_K_M Unsloth](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523) | 2,74 Go | Apache 2.0 |

Le moteur [onnx-asr 0.14.0](https://pypi.org/project/onnx-asr/0.14.0/) utilise ONNX Runtime sur CPU. Les poids sont chargés depuis un dossier déjà présent. Aucun code Python de dépôt de modèle n’est exécuté. Les profils Whisper restent sur Faster-Whisper et CTranslate2.

Rikai conserve les pistes de capture séparées et le son mono à 16 kHz. La détection des zones parlées limite les blocs ONNX à 28 secondes, avec découpe préférentielle aux silences. Les positions des mots restent relatives à la piste originale. Si l’alignement est absent ou incohérent, la transcription conserve la phrase avec les bornes du passage. Les scores de confiance ne sont pas calibrés de façon identique entre familles. Les hypothèses provisoires et la dictée simple évitent le coût d’un alignement inutile.

## Autres traitements passés en revue

- **Traduction** — Le [M2M100 INT8](https://huggingface.co/jncraton/m2m100_418M-ct2-int8) installé correspond à la révision publiée. Il conserve les 100 langues et la traduction CPU ou CUDA. [TranslateGemma 4B](https://huggingface.co/google/translategemma-4b-it) nécessite une acceptation d’accès et un moteur différent. [NLLB distilled](https://huggingface.co/facebook/nllb-200-distilled-600M) est distribué sous CC BY-NC 4.0. Aucun gain mesuré ne justifie de modifier le parcours actuel.
- **Intervenants** — Rikai garde les modèles locaux de segmentation pyannote 3 et d’empreintes vocales CAM++. [Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) exige un accord d’accès et son pipeline complet. [Sortformer 2.1](https://huggingface.co/nvidia/diar_streaming_sortformer_4spk-v2.1) vise quatre locuteurs. Remplacer le modèle d’empreintes nécessiterait de vérifier la compatibilité des profils vocaux existants et de recalibrer les seuils. Aucun profil vocal n’a été modifié.
- **Synthèse vocale** — Le code actuel de Rikai ne contient pas de lecteur texte vers voix. [Qwen3-TTS CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice) prend en charge le français. [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M) est une autre piste légère. Une fonction de lecture de comptes rendus ou de voix off demanderait une intégration dédiée.
- **Résumés et commandes** — Les GGUF historiques [Qwen3 Instruct](https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF) et [Qwen2.5](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF) restent disponibles. Les nouveaux GGUF traitent uniquement du texte. Le résumé à distance reste configuré par l’utilisateur, avec consentement à chaque opération. Aucune piste n’a été envoyée à une API de transcription.

## Mesures de reconnaissance en français

Le taux d’erreur sur les mots (WER) cumule les substitutions, les suppressions et les insertions, puis divise le total par le nombre de mots de référence. **Plus il est bas, mieux c’est.** Un multiplicateur de 6,44× indique qu’une seconde de calcul a traité 6,44 secondes de parole. Il ne prédit pas le délai avant le premier mot en direct.

| Profil CPU | Erreurs sur 908 mots | WER | Chargement (s) | Décodage de 41,88 s | Vitesse | Pic mémoire (Mio) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cohere 2 | 34 | **3,74 %** | 7,61 | 6,50 s | 6,44× | 3 153 |
| Cohere 2 Nano | 52 | 5,73 % | 1,15 | 2,25 s | 18,60× | 1 437 |
| Parakeet v3 | 54 | 5,95 % | 1,85 | **1,32 s** | **31,65×** | 1 425 |
| Whisper large-v3-turbo | 69 | 7,60 % | 3,79 | 16,68 s | 2,51× | 1 647 |
| Qwen3-ASR 0.6B avec alignement | 79 | 8,70 % | 3,56 | 15,63 s | 2,68× | 4 075 |
| Whisper small | 136 | 14,98 % | **0,61** | 10,74 s | 3,90× | **674** |

Sur cet échantillon, **Cohere 2 réduit les erreurs de 50,7 % par rapport à Turbo**, avec un pic mémoire environ 1,9 fois plus élevé. Pour des appels brefs, il faut aussi compter le temps de chargement. **Parakeet décode environ 12,6 fois plus vite que Turbo** sur les trois extraits chronométrés. Les deux erreurs d’écart entre Parakeet et Nano sont trop peu nombreuses pour en conclure que l’un est plus précis en général.

### Protocole et limites

- **Précision et mémoire.** Les 32 premiers fichiers associés à une ligne de référence dans l’ordre de l’archive de test [FLEURS français de Google](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/fr_fr), soit 351,60 secondes de parole lue. La troisième colonne de test.tsv donne le texte brut. La comparaison ignore la casse et découpe aux espaces, à la ponctuation et aux apostrophes. Les chiffres et leur transcription en lettres restent distincts. La mémoire est le maximum résident du processus pendant ces 32 extraits, y compris les bibliothèques. Elle ne couvre pas toute l’application.
- **Temps.** Seconde passe séquentielle des six profils sur les trois premiers extraits, un processus par modèle, une mesure chacun. Chargement du moteur après les imports, puis décodage avec horodatage, première inférence comprise, hors lecture des WAV. Les caches disque peuvent influencer ces mesures. Le premier alignement de Qwen est inclus dans le décodage.
- **Configuration.** Linux x64, AMD EPYC 9V45, 4 processeurs virtuels, 16 Gio, 4 threads CPU, modèles INT8, mono 16 kHz. Français imposé quand disponible, Parakeet en détection automatique. Pour Whisper, recherche avec cinq hypothèses, sans texte précédent. Les phrases sont déjà découpées, sans détection de parole, vocabulaire métier ni deuxième passe. La transcription habituelle de Rikai ajoute ses traitements.
- **Horodatages.** Les six moteurs ont donné des mots datés sur chacun des 32 extraits. Ce contrôle ne mesure pas l’écart à une vérité terrain mot par mot. Il faudra encore évaluer les micros de stream, la musique de fond, plusieurs voix simultanées et les noms de jeux. Les valeurs CPU ne sont pas transposables telles quelles à Windows ou CUDA.
- **Chiffres publiés par le fabricant.** La [fiche d’évaluation de Cohere](https://huggingface.co/CohereLabs/cohere-transcribe-2.0#results) indique sur FLEURS français 2,73 % pour Cohere 2, 4,31 % pour Nano, 4,81 % pour Parakeet v3, 4,10 % pour Qwen3-ASR 1.7B, 6,97 % pour le 0.6B et 5,01 % pour Whisper large-v3. Ce dernier est distinct de Turbo. Le corpus, les conversions et le traitement des textes diffèrent de la mesure locale.

Pour reproduire la comparaison depuis la racine du dépôt, activer l’environnement Python du moteur et placer des paires de fichiers WAV et TXT UTF-8 dans un dossier. Chaque fichier WAV doit durer au maximum 30 secondes. Pour FLEURS, utiliser les noms 00 à 31 dans l’ordre décrit plus haut. Exécuter chaque commande séparément pour chaque dossier de modèle installé. Le script fonctionne hors ligne et renvoie des mesures agrégées.

```sh
python scripts/compare-speech.py "dossier-modele" "dossier-wav-txt" --threads 4
python scripts/compare-speech.py "dossier-modele" "dossier-wav-txt" --threads 4 --limit 3
```

## Essai des résumés locaux

Un même échange fictif en quatre passages a été soumis à la fonction de résumé de Rikai sur deux threads CPU. Les quatre sujets étaient la bêta du 12 avril sans date de sortie publique (§11), un essai des sous-titres sur trois clips Twitch avant vendredi (§12), un plafond de 250 € par mois et le refus de 400 € (§13), puis une disponibilité encore à vérifier et un message à envoyer demain matin (§14).

| Profil | Temps total | Pic mémoire (Mio) | Lecture du résultat |
| --- | ---: | ---: | --- |
| Qwen3-4B-Instruct-2507 | 50,24 s | 5 368 | Quatre sujets et les quatre bonnes références. Le résumé précise demain sans rappeler le matin. |
| Qwen3.5 4B | 56,28 s | 4 458 | Quatre sujets, montants et échéances conservés. Une référence superflue au budget dans le point consacré à la bêta. |
| Qwen3.5 2B | 20,00 s | 2 036 | Trois sujets. Omission du budget, chronologie du contact avec Marie ambiguë et référence en trop. |

Le temps inclut l’ouverture du modèle et la génération complète. La longueur des sorties varie. Rikai demande directement une réponse structurée aux deux Qwen3.5 pour contrôler le format des références. Le contrôle automatique vérifie l’existence des passages cités. Il ne garantit pas que le contenu du passage justifie chaque phrase. Un seul échange ne suffit pas pour classer les modèles sur de longues réunions. Qwen2.5 n’a pas été chronométré.

**Conseil pratique.** Conserver Qwen3 4B pour les comptes rendus importants, contrôler les chiffres et les échéances en ouvrant les références. Tester le 2B pour des brouillons courts sur une machine plus limitée. Pour juger la qualité d’un résumé indépendamment de la reconnaissance vocale, comparer les modèles à partir de la même transcription corrigée.
