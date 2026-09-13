"""KIVA local voice service: dual-engine TTS with Kiva's cloned reference.

Runs on 127.0.0.1:8020. Reference audio never leaves the machine.
Install (once, heavy): pip install -r src/voice/requirements-voice.txt
Run: python src/voice/server.py

Engines (lazy-loaded, env-switchable):
  - f5_spanish: F5-TTS + jpgallegoar/F5-Spanish (cc0-1.0, commercial-safe).
    Best documented quality for Spanish zero-shot; fine-tuning ecosystem.
  - chatterbox_latam: Chatterbox Multilingual V3, es-mx-latam pack (MIT).
    Native PerTh watermark + emotion exaggeration knob + paralinguistic tags.
"""
from __future__ import annotations

import io
import os
import re
import shutil
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

HOME = Path.home()
DEFAULT_REF = os.environ.get(
    "KIVA_VOICE_REF", str(HOME / "voz_kiva" / "ref_10s.wav")
)
DEFAULT_REF_TEXT_FILE = os.environ.get(
    "KIVA_VOICE_REF_TEXT", str(HOME / "voz_kiva" / "ref_10s.txt")
)

# Spanish community checkpoint, cc0-1.0 (commercial-safe). See docs/VOZ_KIVA.md
# and F5-TTS SHARED.md: jpgallegoar/F5-Spanish, 218 h (VoxPopuli + TEDx + crowd).
SPANISH_REPO = os.environ.get("KIVA_VOICE_HF_REPO", "jpgallegoar/F5-Spanish")
SPANISH_CKPT = os.environ.get("KIVA_VOICE_CKPT_FILE", "model_1250000.safetensors")
SPANISH_VOCAB = os.environ.get("KIVA_VOICE_VOCAB_FILE", "vocab.txt")
MODEL_TYPE = os.environ.get("KIVA_VOICE_MODEL_TYPE", "F5TTS_Base")

# Chatterbox multilingual V3 is MIT and supports Spanish; the docs decision is
# to benchmark it against F5-Spanish with ECAPA before choosing a default.
CHATTERBOX_LANGUAGE = os.environ.get("KIVA_VOICE_CB_LANG", "es")
CHATTERBOX_T3_MODEL = os.environ.get("KIVA_VOICE_CB_T3", "v3")

app = FastAPI(title="KIVA Voice", version="0.2.0")
_ENGINE_CACHE: dict[str, Any] = {}


def _module_available(name: str) -> bool:
    import importlib.util

    return importlib.util.find_spec(name) is not None


def _ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def normalize_spanish_text(text: str) -> str:
    """Apply conservative service-side text normalization for TTS input."""
    cleaned = " ".join(text.split())
    cleaned = cleaned.replace("...", ", ").replace("…", ", ")
    cleaned = cleaned.replace(" :", ",").replace(" ;", ",")
    cleaned = cleaned.replace(" — ", ", ").replace(" – ", ", ")
    cleaned = cleaned.rstrip()
    if cleaned and cleaned[-1] not in ".,!?;:":
        cleaned += "."
    try:
        from num2words import num2words  # type: ignore

        def _replace_number(match: Any) -> str:
            try:
                return num2words(int(match.group(0)), lang="es")
            except Exception:
                return match.group(0)

        cleaned = re.sub(r"\b\d+\b", _replace_number, cleaned)
    except Exception:
        # num2words is optional; digits are passed through unchanged.
        pass
    return cleaned


def _split_text(text: str, max_chars: int = 700) -> list[str]:
    """Split long generations into sentence-ish chunks."""
    text = normalize_spanish_text(text)
    if len(text) <= max_chars:
        return [text]
    sentences = re.split(r"(?<=[.!?])\s+", text)
    chunks: list[str] = []
    current = ""
    for sentence in sentences:
        candidate = f"{current} {sentence}".strip()
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                chunks.append(current)
            current = sentence
    if current:
        chunks.append(current)
    return chunks or [text]


def get_f5_engine() -> Any:
    """Lazy-load F5-TTS with the Spanish cc0 checkpoint (downloaded once)."""
    if "f5_spanish" in _ENGINE_CACHE:
        return _ENGINE_CACHE["f5_spanish"]
    try:
        from f5_tts.api import F5TTS
        from huggingface_hub import hf_hub_download
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="F5-TTS no instalado: pip install -r src/voice/requirements-voice.txt",
        ) from error
    try:
        ckpt_file = hf_hub_download(SPANISH_REPO, SPANISH_CKPT)
        vocab_file = hf_hub_download(SPANISH_REPO, SPANISH_VOCAB)
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail=f"No se pudo descargar el modelo espanol ({SPANISH_REPO}): {error}",
        ) from error
    _ENGINE_CACHE["f5_spanish"] = F5TTS(
        model=MODEL_TYPE, ckpt_file=ckpt_file, vocab_file=vocab_file
    )
    return _ENGINE_CACHE["f5_spanish"]


def get_f5_v1_engine() -> Any:
    """Lazy-load stock F5TTS v1 Base (benchmark reference)."""
    if "f5_v1" in _ENGINE_CACHE:
        return _ENGINE_CACHE["f5_v1"]
    try:
        from f5_tts.api import F5TTS
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="F5-TTS no instalado: pip install -r src/voice/requirements-voice.txt",
        ) from error
    _ENGINE_CACHE["f5_v1"] = F5TTS(model="F5TTS_v1_Base", device="cpu")
    return _ENGINE_CACHE["f5_v1"]


def get_chatterbox_engine() -> Any:
    """Lazy-load Chatterbox Multilingual V3 for the configured language."""
    if "chatterbox_latam" in _ENGINE_CACHE:
        return _ENGINE_CACHE["chatterbox_latam"]
    try:
        import torch
        from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="Chatterbox no instalado: pip install -r src/voice/requirements-voice.txt",
        ) from error
    device = "cuda" if torch.cuda.is_available() else "cpu"
    try:
        engine = ChatterboxMultilingualTTS.from_pretrained(
            device=device, t3_model=CHATTERBOX_T3_MODEL
        )
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail=f"No se pudo cargar Chatterbox Multilingual V3: {error}",
        ) from error
    _ENGINE_CACHE["chatterbox_latam"] = engine
    return engine


def _read_ref_text(path: str) -> str:
    ref_file = Path(path)
    if ref_file.exists():
        return ref_file.read_text(encoding="utf-8").strip()
    return ""


def _to_mono_float32(samples: Any, sample_rate: int) -> tuple[Any, int]:
    """Best-effort conversion of engine output into mono float32 samples."""
    try:
        import numpy as np
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="numpy no instalado: pip install -r src/voice/requirements-voice.txt",
        ) from error

    array = np.asarray(samples, dtype=np.float32)
    if array.ndim > 1:
        array = np.mean(array, axis=0)
    return array.astype(np.float32), sample_rate


def _concat_samples(parts: list[tuple[Any, int]]) -> tuple[Any, int]:
    try:
        import numpy as np
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="numpy no instalado: pip install -r src/voice/requirements-voice.txt",
        ) from error

    if not parts:
        raise HTTPException(status_code=500, detail="Sintesis vacia")
    rate = parts[0][1]
    arrays = []
    for samples, part_rate in parts:
        if part_rate != rate:
            raise HTTPException(
                status_code=500,
                detail="Tasa de muestreo inconsistente entre fragmentos",
            )
        arrays.append(np.asarray(samples, dtype=np.float32).reshape(-1))
    return np.concatenate(arrays).astype(np.float32), rate


def _maybe_apply_perth_watermark(samples: Any, sample_rate: int) -> tuple[Any, bool]:
    """Apply Perth watermark only when requested and available."""
    try:
        import numpy as np
        import perth
    except Exception:
        return samples, False
    try:
        import numpy as np  # noqa: F811

        watermarker = perth.PerthImplicitWatermarker()
        marked = watermarker.apply_watermark(
            np.asarray(samples, dtype=np.float32), sample_rate=sample_rate
        )
        return np.asarray(marked, dtype=np.float32), True
    except Exception:
        return samples, False


class SynthesizeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    engine: Literal["f5_spanish", "chatterbox_latam", "f5_v1"] = "f5_spanish"
    ref_audio: Optional[str] = None
    ref_text: Optional[str] = None
    style: Optional[str] = "neutral"
    nfe_step: int = Field(default=24, ge=4, le=64)
    speed: float = Field(default=1.0, ge=0.5, le=1.5)
    exaggeration: float = Field(default=0.5, ge=0.0, le=1.0)
    watermark: bool = True
    max_chars: int = Field(default=700, ge=120, le=1500)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "engines": {
            "f5_spanish": {
                "available": _module_available("f5_tts"),
                "checkpoint": f"{SPANISH_REPO}/{SPANISH_CKPT}",
                "license": "cc0-1.0",
            },
            "chatterbox_latam": {
                "available": _module_available("chatterbox"),
                "language": CHATTERBOX_LANGUAGE,
                "license": "MIT",
            },
            "f5_v1": {
                "available": _module_available("f5_tts"),
                "checkpoint": "SWivid/F5-TTS/F5TTS_v1_Base",
                "license": "cc-by-nc-4.0 (referencia de benchmark, no comercial)",
            },
        },
        "ffmpeg": _ffmpeg_available(),
        "ref": DEFAULT_REF,
    }


@app.post("/synthesize")
def synthesize(request: SynthesizeRequest) -> Response:
    if not request.text.strip():
        raise HTTPException(status_code=400, detail="text vacio")
    ref_audio = request.ref_audio or DEFAULT_REF
    if not Path(ref_audio).exists():
        raise HTTPException(
            status_code=404,
            detail=f"Audio de referencia no encontrado: {ref_audio}. Graba segun docs/GUION_GRABACION.md",
        )
    ref_text = request.ref_text or _read_ref_text(DEFAULT_REF_TEXT_FILE)

    chunks = _split_text(request.text, max_chars=request.max_chars)
    parts: list[tuple[Any, int]] = []
    watermark_applied = False

    try:
        import soundfile as sf
    except ImportError as error:
        raise HTTPException(
            status_code=503,
            detail="soundfile no instalado: pip install -r src/voice/requirements-voice.txt",
        ) from error

    try:
        if request.engine in ("f5_spanish", "f5_v1"):
            engine = get_f5_engine() if request.engine == "f5_spanish" else get_f5_v1_engine()
            if not ref_text:
                raise HTTPException(
                    status_code=400,
                    detail="F5-TTS requiere ref_text exacto para clon zero-shot",
                )
            for chunk in chunks:
                wav, sample_rate, _spectrogram = engine.infer(
                    ref_file=ref_audio,
                    ref_text=ref_text,
                    gen_text=chunk,
                    nfe_step=request.nfe_step,
                    speed=request.speed,
                )
                samples, rate = _to_mono_float32(wav, sample_rate)
                if request.watermark:
                    samples, applied = _maybe_apply_perth_watermark(samples, rate)
                    watermark_applied = watermark_applied or applied
                parts.append((samples, rate))
        else:
            engine = get_chatterbox_engine()
            for chunk in chunks:
                generated = engine.generate(
                    chunk,
                    language_id=CHATTERBOX_LANGUAGE,
                    audio_prompt_path=ref_audio,
                    exaggeration=request.exaggeration,
                )
                try:
                    import torch

                    tensor = generated.detach().cpu()
                    samples = tensor.numpy().reshape(-1).astype("float32")
                    rate = int(getattr(engine, "sr", 24000))
                except Exception as error:
                    raise HTTPException(
                        status_code=500,
                        detail=f"Salida inesperada de Chatterbox: {error}",
                    ) from error
                # Chatterbox already embeds its native PerTh watermark.
                watermark_applied = True
                parts.append((samples, rate))

        samples, rate = _concat_samples(parts)
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=500, detail=str(error)) from error

    buffer = io.BytesIO()
    sf.write(buffer, samples, rate, format="WAV")
    headers = {
        "X-KIVA-Engine": request.engine,
        "X-KIVA-Watermark": "native" if request.engine == "chatterbox_latam" else ("perth" if watermark_applied else "none"),
        "X-KIVA-Chunks": str(len(parts)),
    }
    return Response(content=buffer.getvalue(), media_type="audio/wav", headers=headers)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8020, log_level="info")
