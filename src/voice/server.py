"""KIVA voice service: local F5-TTS synthesis with Kiva's cloned reference.

Runs on 127.0.0.1:8020. Reference audio never leaves the machine.
Install (once, heavy): pip install -r src/voice/requirements-voice.txt
Run: python src/voice/server.py
"""
import io
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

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
SPANISH_CKPT = os.environ.get("KIVA_VOICE_CKPT_FILE", "model_159600.safetensors")
SPANISH_VOCAB = os.environ.get("KIVA_VOICE_VOCAB_FILE", "vocab.txt")
MODEL_TYPE = os.environ.get("KIVA_VOICE_MODEL_TYPE", "F5TTS_Base")

app = FastAPI(title="KIVA Voice", version="0.1.0")
_engine = None


def get_engine():
    """Lazy-load F5-TTS with the Spanish cc0 checkpoint (downloaded once)."""
    global _engine
    if _engine is None:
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
        _engine = F5TTS(model_type=MODEL_TYPE, ckpt_file=ckpt_file, vocab_file=vocab_file)
    return _engine


def _read_ref_text(path: str) -> str:
    ref_file = Path(path)
    if ref_file.exists():
        return ref_file.read_text(encoding="utf-8").strip()
    return ""


class SynthesizeRequest(BaseModel):
    text: str
    ref_audio: str | None = None
    ref_text: str | None = None
    nfe_step: int = 24
    speed: float = 1.0


@app.get("/health")
def health():
    return {"status": "ok", "engine": "f5-tts", "ref": DEFAULT_REF}


@app.post("/synthesize")
def synthesize(request: SynthesizeRequest):
    if not request.text.strip():
        raise HTTPException(status_code=400, detail="text vacio")
    ref_audio = request.ref_audio or DEFAULT_REF
    if not Path(ref_audio).exists():
        raise HTTPException(
            status_code=404,
            detail=f"Audio de referencia no encontrado: {ref_audio}. Graba segun docs/GUION_GRABACION.md",
        )
    ref_text = request.ref_text or _read_ref_text(DEFAULT_REF_TEXT_FILE)

    engine = get_engine()
    try:
        wav, sample_rate, _spectrogram = engine.infer(
            ref_file=ref_audio,
            ref_text=ref_text,
            gen_text=request.text,
            nfe_step=request.nfe_step,
            speed=request.speed,
        )
    except Exception as error:  # engine errors surface as 500 with detail
        raise HTTPException(status_code=500, detail=str(error)) from error

    import soundfile as sf

    buffer = io.BytesIO()
    sf.write(buffer, wav, sample_rate, format="WAV")
    return Response(content=buffer.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8020, log_level="info")
