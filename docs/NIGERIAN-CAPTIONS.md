# Captions for Nigerian speech

Open the editor's **Captions** panel. Everything runs on your computer. Each model downloads once and then works offline.

## Languages

| Language | What to pick | Notes |
|---|---|---|
| Nigerian English | Language: Nigerian English, Quality: Accurate or Best | Use **Word fixes** for names, places and slang the model mishears. |
| Nigerian Pidgin | Language: Nigerian Pidgin | Built-in models write Pidgin as English ("wetin" may come out as "what in"). Word fixes help. For proper Pidgin spelling, use a Pidgin custom model. |
| Yoruba | Language: Yoruba, Quality: **Best** | Fast and Accurate are weak on Yoruba. Tone marks are often missing. |
| Hausa | Language: Hausa, Quality: **Best** | Same as Yoruba. |
| Igbo | Quality: **Custom model** | Whisper has no Igbo. Built-in models would write it as English. |

**Default (English):** the speech library can't detect the spoken language. With no language set, built-in models assume English, so always pick the language for Nigerian speech.

## English captions from any language

Set **Captions in → English**, or click **Translate to English** once captions exist. Whisper translates Yoruba, Hausa, Pidgin and other speech straight to English. It's rougher than transcription, so read the lines before you export.

## Word fixes

One rule per line, `wrong => right`:

```
ogre => oga
what in => wetin
lay goss => Lagos
um =>
```

Rules match whole words in any case. A capital at the start of a sentence is kept. An empty right side deletes the word. New captions get the fixes automatically. **Apply to these captions** fixes the lines you already have.

## Live captions

Live captions always use the Fast model so they keep up on ordinary laptops. Language, translate and word fixes still apply. For Yoruba, Hausa or Igbo, record first, then **Generate** with Best or your custom model.

## Custom model (Igbo, better Pidgin, Nigerian accents)

ScreenRec loads Whisper models in the transformers.js layout: `onnx/encoder_model_quantized.onnx` and `onnx/decoder_model_merged_quantized.onnx`, plus the config and tokenizer files. Most Nigerian fine-tunes on Hugging Face are PyTorch checkpoints, so convert one first:

```bash
pip install "optimum[onnxruntime]" transformers huggingface_hub
huggingface-cli login
python scripts/convert_caption_model.py SOURCE_MODEL out/ --language yoruba --push your-name/my-model-screenrec
```

Then go to Captions → Quality → **Custom model** and enter `your-name/my-model-screenrec`.

- A custom model is used without a forced language. It uses the language stored in its `generation_config.json` (`--language` sets this), or English if none is stored.
- English-only models (fine-tuned from `whisper-*.en`) work too. They just can't translate.
- Prefer models fine-tuned from whisper-tiny, base or small. Medium and large are too slow on a laptop CPU.

Candidates found on Hugging Face (Dec 2026, none checked for quality): `ocansey/whisper-small-nigerian-pidgin`, `rishabbahal/whisper-small-nigerian-accent` (Nigerian English), `LyngualLabs/whisper-small-yoruba`, `benjaminogbonna/whisper-tiny-for-nigerian-common-languages` (reported WER is high). Check each model's licence before you ship it. Some Nigerian-English models use `cc-by-nc` data.

`scripts/convert_caption_model.py` hasn't been run end to end yet.
