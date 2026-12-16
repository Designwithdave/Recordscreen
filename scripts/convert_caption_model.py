#!/usr/bin/env python3
"""
Convert a fine-tuned Whisper model (e.g. Yoruba, Igbo or Nigerian Pidgin) into
the layout ScreenRec's captions load (transformers.js, 8-bit ONNX), and
optionally upload it to your Hugging Face account.

    pip install "optimum[onnxruntime]" transformers huggingface_hub
    python scripts/convert_caption_model.py SOURCE_MODEL OUTPUT_DIR \
        [--language yoruba] [--push your-name/whisper-small-yoruba-screenrec]

SOURCE_MODEL is a Hugging Face model id or a local folder with a PyTorch or
safetensors Whisper checkpoint. Then, in ScreenRec: Captions -> Quality ->
Custom model, and enter the repo name you pushed to.

Output layout (what transformers.js looks for with dtype q8):
    OUTPUT_DIR/config.json, generation_config.json, tokenizer files ...
    OUTPUT_DIR/onnx/encoder_model_quantized.onnx
    OUTPUT_DIR/onnx/decoder_model_merged_quantized.onnx

Runs on a laptop CPU or in a free Google Colab notebook. whisper-small takes
a few minutes and needs about 4 GB of RAM.
"""
import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", help="Hugging Face model id or local folder (Whisper fine-tune)")
    parser.add_argument("output", help="Folder to write the converted model to")
    parser.add_argument(
        "--language",
        help="Language the model was trained to output, as Whisper names it (e.g. yoruba, hausa, english). "
        "Stored in generation_config.json so ScreenRec uses it automatically. For Igbo or Pidgin use the "
        "language token the fine-tune was trained with (often yoruba or english).",
    )
    parser.add_argument("--push", metavar="OWNER/NAME", help="Upload the result to this Hugging Face repo")
    args = parser.parse_args()

    try:
        from optimum.exporters.onnx import main_export
        from onnxruntime.quantization import QuantType, quantize_dynamic
    except ImportError:
        print('Missing packages. Run: pip install "optimum[onnxruntime]" transformers huggingface_hub', file=sys.stderr)
        return 1

    out = Path(args.output)
    onnx_dir = out / "onnx"
    onnx_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        print(f"Exporting {args.source} to ONNX...")
        # "-with-past" produces decoder_model_merged.onnx (one decoder for the
        # first and later steps), which transformers.js expects.
        main_export(args.source, output=tmp_path, task="automatic-speech-recognition-with-past")

        for name in ("encoder_model", "decoder_model_merged"):
            src = tmp_path / f"{name}.onnx"
            if not src.exists():
                print(f"Export did not produce {src.name}; update optimum and try again.", file=sys.stderr)
                return 1
            dst = onnx_dir / f"{name}_quantized.onnx"
            print(f"Quantizing {src.name} -> onnx/{dst.name} ...")
            # MatMul/Gemm only: quantized Conv (ConvInteger) isn't supported by
            # onnxruntime-web, and the convolutions are a tiny part of Whisper.
            quantize_dynamic(
                model_input=str(src),
                model_output=str(dst),
                weight_type=QuantType.QUInt8,
                op_types_to_quantize=["MatMul", "Gemm"],
                extra_options={"EnableSubgraph": True},
            )

        for item in tmp_path.iterdir():
            if item.suffix in {".json", ".txt"}:
                shutil.copy2(item, out / item.name)

    gen_path = out / "generation_config.json"
    if args.language and gen_path.exists():
        gen = json.loads(gen_path.read_text(encoding="utf-8"))
        gen["language"] = args.language.lower()
        gen.setdefault("task", "transcribe")
        gen_path.write_text(json.dumps(gen, indent=2), encoding="utf-8")
        print(f"Set default language to {args.language.lower()} in generation_config.json")

    size_mb = sum(f.stat().st_size for f in onnx_dir.iterdir()) / 1e6
    print(f"Done: {out} (model files ≈ {size_mb:.0f} MB to download in ScreenRec)")

    if args.push:
        from huggingface_hub import HfApi

        api = HfApi()
        api.create_repo(args.push, exist_ok=True)
        api.upload_folder(folder_path=str(out), repo_id=args.push, commit_message="ScreenRec captions model (transformers.js q8)")
        print(f"Uploaded to https://huggingface.co/{args.push}")
        print(f"In ScreenRec: Captions -> Quality -> Custom model -> {args.push}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
