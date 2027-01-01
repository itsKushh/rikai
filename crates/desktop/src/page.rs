#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Page {
    Home,
    New,
    Library,
    Modules,
    Music,
    Clips,
    Remote,
    Tournament,
    Media,
    Live,
    Follow,
    Project,
    Detail,
    Profiles,
    Settings,
    StorageChange,
    ConfirmDownload(&'static str),
}

impl Page {
    pub(crate) const MODEL_PRESETS: [&'static str; 8] = [
        "Rapide",
        "Équilibré",
        "Haute qualité",
        "Précision Turbo",
        "Cohere 2 Nano",
        "Parakeet v3",
        "Qwen3-ASR",
        "Cohere 2",
    ];

    pub(crate) fn speech_model(preset: &str) -> (&'static str, &'static str) {
        match preset {
            "Rapide" => ("Systran/faster-whisper-base", "Whisper base"),
            "Équilibré" => ("Systran/faster-whisper-small", "Whisper small"),
            "Haute qualité" => ("Systran/faster-whisper-medium", "Whisper medium"),
            "Précision Turbo" => (
                "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
                "large-v3-turbo",
            ),
            "Cohere 2 Nano" => ("istupakov/cohere-transcribe-2.0-nano-onnx", "CPU · 489 Mo"),
            "Parakeet v3" => ("istupakov/parakeet-tdt-0.6b-v3-onnx", "CPU · 660 Mo"),
            "Qwen3-ASR" => ("istupakov/qwen3-asr-0.6b-onnx", "CPU · 1,74 Go"),
            "Cohere 2" => ("istupakov/cohere-transcribe-2.0-onnx", "CPU · 2,20 Go"),
            _ => ("", ""),
        }
    }

    pub(crate) fn onnx_speech(folder: &str) -> bool {
        !folder.is_empty()
            && std::path::Path::new(folder)
                .join("encoder-model.int8.onnx")
                .is_file()
    }

    pub(crate) fn speech_ready(folder: &str) -> bool {
        !folder.is_empty()
            && (Self::onnx_speech(folder)
                || std::path::Path::new(folder).join("model.bin").is_file())
    }

    pub(crate) fn answer_download(&mut self, approved: bool) -> Option<&'static str> {
        let Self::ConfirmDownload(preset) = *self else {
            return None;
        };
        if !approved {
            *self = Self::Settings;
        }
        approved.then_some(preset)
    }
}

#[cfg(test)]
mod tests {
    use super::Page;

    #[test]
    fn each_preset_requires_its_own_confirmation() {
        for preset in Page::MODEL_PRESETS {
            let (repo, label) = Page::speech_model(preset);
            assert!(!repo.is_empty() && !label.is_empty());
            let mut page = Page::ConfirmDownload(preset);
            assert_eq!(page.answer_download(false), None);
            assert_eq!(page, Page::Settings);
            assert_eq!(page.answer_download(true), None);

            page = Page::ConfirmDownload(preset);
            assert_eq!(page.answer_download(true), Some(preset));
            assert_eq!(page, Page::ConfirmDownload(preset));
        }

        for mut page in [
            Page::Home,
            Page::New,
            Page::Library,
            Page::Detail,
            Page::Profiles,
            Page::StorageChange,
        ] {
            let current = page;
            assert_eq!(page.answer_download(true), None);
            assert_eq!(page, current);
        }
    }
}
