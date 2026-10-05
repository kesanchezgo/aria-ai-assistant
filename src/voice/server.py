"""KIVA local voice service: dual-engine TTS with Kiva's cloned reference.

Runs on 127.0.0.1:8020. Reference audio never leaves the machine.
Install (once, heavy): pip install -r src/voice/requirements-voice.txt
Run: python src/voice/server.py

Engines (lazy-loaded, env-switchable):
  - chatterbox_latam (DEFAULT): Chatterbox Multilingual V3, es pack (MIT).
    Native PerTh watermark + emotion exaggeration knob + paralinguistic tags.
    Ganador del A/B ECAPA con la voz del dueno (2026-09-13).
  - f5_spanish: F5-TTS + jpgallegoar/F5-Spanish (cc0-1.0, commercial-safe).
    Mejor calidad zero-shot documentada; timbre peninsular heredado del corpus.
    Disponible en el selector como alternativa.
"""
from __future__ import annotations

import asyncio
import importlib.util
import io
import os
import re
import shutil
import subprocess
import sys
import time
import secrets
from pathlib import Path
from typing import Any, Literal, Optional

HOME = Path.home()
# Raiz del repo: src/voice/server.py -> ../../ = raiz. El default real vive ahi,
# no en HOME (el valor HOME/ref_10s.wav era un placeholder que nunca existio).
REPO_ROOT = Path(__file__).resolve().parent.parent.parent
REPO_REF_DIR = REPO_ROOT / "voz_kiva" / "ref"
LEGACY_HOME_REF = HOME / "voz_kiva" / "ref_10s.wav"

# Token compartido: el server solo atiende requests del dueno (main Electron /
# acceptance). KIVA_VOICE_TOKEN (env) tiene prioridad; si no existe, se genera
# uno y se persiste en voice/.voice-token para que el main lo lea.
TOKEN_FILE = REPO_ROOT / "voice" / ".voice-token"


def _load_or_create_token() -> str:
    env_token = os.environ.get("KIVA_VOICE_TOKEN", "").strip()
    if env_token:
        return env_token
    try:
        existing = TOKEN_FILE.read_text(encoding="utf-8").strip()
        if existing:
            return existing
    except OSError:
        pass
    token = secrets.token_urlsafe(32)
    try:
        TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
        TOKEN_FILE.write_text(token, encoding="utf-8")
        if os.name != "nt":
            TOKEN_FILE.chmod(0o600)
    except OSError:
        pass  # sin file el main no podra autenticarse; log claro al arrancar
    return token


_VOICE_TOKEN = _load_or_create_token()


def _require_token(request: Request) -> None:
    provided = request.headers.get("x-kiva-token", "")
    if not _VOICE_TOKEN or not secrets.compare_digest(provided, _VOICE_TOKEN):
        raise HTTPException(status_code=401, detail="Token de voz no valido")


def _project_voice_python() -> Path:
    """Return the repository voice interpreter for the current platform."""
    if os.name == "nt":
        return REPO_ROOT / ".venv-voice" / "Scripts" / "python.exe"
    return REPO_ROOT / ".venv-voice" / "bin" / "python"


def _ensure_project_voice_environment() -> None:
    """Re-exec direct launches with the environment that owns Chatterbox.

    FastAPI can be installed in a system interpreter while the heavy TTS
    engine is installed in `.venv-voice`. That combination lets Uvicorn start
    successfully and only fails later on the first synthesis request. A
    direct `python src/voice/server.py` launch therefore adopts the project
    interpreter before importing FastAPI or loading any model.
    """
    if os.environ.get("KIVA_VOICE_NO_REEXEC") == "1":
        return

    target = _project_voice_python()
    current = Path(sys.executable).resolve()
    if not target.exists() or current == target.resolve():
        return

    # Do not replace a usable environment with another interpreter. The
    # project venv is preferred only when it exists and is different from the
    # interpreter that launched this script.
    if importlib.util.find_spec("chatterbox") is not None:
        return

    print(
        f"[KIVA voice] Chatterbox no esta en {current}; "
        f"reintentando con {target}",
        flush=True,
    )
    result = subprocess.call([str(target), str(Path(__file__).resolve()), *sys.argv[1:]])
    raise SystemExit(result)


# Must run before FastAPI imports: a bare system Python may not have the web
# stack either, while the project environment contains the complete service.
_ensure_project_voice_environment()

from fastapi import FastAPI, Request, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field


def _default_ref() -> str:
    candidate = REPO_REF_DIR / "ref_neutral.WAV"
    if candidate.exists():
        return str(candidate)
    if LEGACY_HOME_REF.exists():
        return str(LEGACY_HOME_REF)
    return str(candidate)


DEFAULT_REF = os.environ.get("KIVA_VOICE_REF", _default_ref())
DEFAULT_REF_TEXT_FILE = os.environ.get(
    "KIVA_VOICE_REF_TEXT", str(Path(DEFAULT_REF).with_suffix(".txt"))
)

# Estilo (selector de la UI) -> archivo de referencia. El sistema toma TODAS las
# referencias y el estilo elige cual usar. Nada manual despues de configurado.
STYLE_TO_REF = {
    "neutral": "ref_neutral.WAV",
    "calmo": "ref_calmo.WAV",
    "espontaneo": "ref_espontaneo.WAV",
    "formal": "ref_formal.WAV",
    "irritado": "ref_irritado.WAV",
    "riendo": "ref_riendo.WAV",
}

# Deteccion automatica de estilo vocal (PerTTS 2026, SCOPUS_ID:105024095609).
# El humano no selecciona estilo: el contenido emocional del TEXTO decide el
# clip de referencia. Reglas deterministicas sobre el texto ya normalizado:
# pregunta tensa / bug / error -> irritado; risa / humor -> riendo;
# entrevista / formal / desconocido -> formal; explicacion pausada -> calmo;
# charla casual -> espontaneo; resto -> neutral. Nada manual en la UI.
STYLE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "riendo": ("jaja", "xd", ":d", "risa", "chiste", "divertido", "genial", "buenísimo", "buenisimo"),
    "irritado": ("error", "bug", "fallo", "falla", "mierda", "carajo", "rayos", "wtf", "no compila", "urgente", "dolor de cabeza"),
    "formal": ("entrevista", "gerente", "estimado", "desconocido", "reunion formal", "presento"),
    "calmo": ("tranquilo", "paso a paso", "respira", "con calma", "te explico"),
    "espontaneo": ("oye", "ps", "al toque", "que tal", "contame", "chevere"),
}


def detect_style(text: str, explicit: str | None = None) -> str:
    wanted = (explicit or "").strip().lower()
    if wanted and wanted != "auto" and wanted in STYLE_TO_REF:
        return wanted
    lowered = text.lower()
    for style, keywords in STYLE_KEYWORDS.items():
        if any(kw in lowered for kw in keywords):
            return style
    # Interrogacion tensa o frustracion tecnica -> irritado suave.
    if "?" in text and any(kw in lowered for kw in ("por que", "porque", "como", "cuando")):
        return "calmo"
    return "neutral"


# Spanish community checkpoint, cc0-1.0 (commercial-safe). See docs/VOZ_KIVA.md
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

# Cola unitaria: TTS autoregresivo satura 1 dispositivo. En cualquier equipo
# (CPU 4 hilos o GPU 4GB o workstation), 2 síntesis paralelas se pelean por
# el mismo compute y ambas tardan el doble. FIFO con timeout: la segunda
# espera su turno en vez de degradar la primera. KIVA_SYNTH_QUEUE_S=600.
_SYNTH_LOCK = asyncio.Lock()
_SYNTH_QUEUE_TIMEOUT_S = float(os.environ.get("KIVA_SYNTH_QUEUE_S", "600"))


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


def _cuda_usable(min_free_mib: float = 2500.0) -> bool:
    """CUDA solo si hay VRAM libre real. En GTX 1050 Ti 4GB con Windows
    (~2.6GB ocupados por el SO), Chatterbox (~1GB) entra justo; si no hay
    sitio, forzar CPU es 20x mas rapido que el thrashing GPU->swap."""
    try:
        import torch

        if not torch.cuda.is_available():
            return False
        free, total = torch.cuda.mem_get_info(0)
        return (free / 1024 / 1024) >= min_free_mib
    except Exception:
        return False


def _torch_build() -> str:
    """cpu | cuda: que build de torch esta instalada (no que GPU existe)."""
    try:
        import torch

        version = getattr(torch, "__version__", "")
        if "+cpu" in version:
            return "cpu"
        if torch.cuda.is_available():
            return "cuda"
        return "cpu-able"
    except Exception:
        return "unknown"


def recommend_device() -> dict[str, object]:
    """Primera vez o cambio de equipo: analiza y recomienda sin preguntar.
    cuda solo si build CUDA + VRAM libre; si no, cpu."""
    try:
        import torch

        build = _torch_build()
        cuda_present = torch.cuda.is_available()
        free_mib: float | None = None
        total_mib: float | None = None
        gpu_name: str | None = None
        if cuda_present:
            try:
                free, total = torch.cuda.mem_get_info(0)
                free_mib = round(free / 1024 / 1024, 1)
                total_mib = round(total / 1024 / 1024, 1)
                gpu_name = torch.cuda.get_device_name(0)
            except Exception:
                pass
        device = "cuda" if (build == "cuda" and _cuda_usable()) else "cpu"
        reasons: list[str] = []
        if build != "cuda":
            reasons.append("torch CPU: instala build CUDA para GPU")
        elif not cuda_present:
            reasons.append("sin CUDA visible")
        elif (free_mib or 0) < 2500.0:
            reasons.append(f"VRAM libre {free_mib}MiB < 2500 requeridos")
        else:
            reasons.append("VRAM suficiente para Chatterbox")
        return {
            "device": device,
            "torch_build": build,
            "cuda_present": cuda_present,
            "gpu_name": gpu_name,
            "free_mib": free_mib,
            "total_mib": total_mib,
            "reasons": reasons,
        }
    except Exception as error:
        return {"device": "cpu", "error": str(error)}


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
            detail=(
                f"Chatterbox no instalado en {sys.executable}: "
                "pip install -r src/voice/requirements-voice.txt"
            ),
        ) from error
    # KIVA_VOICE_DEVICE=auto (default) | cpu | cuda. Auto = CUDA solo con VRAM.
    forced = os.environ.get("KIVA_VOICE_DEVICE", "auto").strip().lower()
    if forced == "cpu":
        device = "cpu"
    elif forced == "cuda":
        # cuda forzado aun con build CPU cae a cpu (torch lo ignora seguro).
        device = "cuda" if torch.cuda.is_available() else "cpu"
    else:
        device = "cuda" if _cuda_usable() else "cpu"
    try:
        # chatterbox-tts 0.1.7: from_pretrained(device) — sin kwarg t3_model.
        engine = ChatterboxMultilingualTTS.from_pretrained(device=device)
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail=f"No se pudo cargar Chatterbox Multilingual V3: {error}",
        ) from error
    _ENGINE_CACHE["chatterbox_latam"] = engine
    return engine


def _style_candidates(style: str | None) -> list[str]:
    name = (style or "neutral").strip().lower() or "neutral"
    ordered = [STYLE_TO_REF.get(name, STYLE_TO_REF["neutral"])]
    ordered.append(STYLE_TO_REF["neutral"])
    seen: list[str] = []
    for item in ordered:
        if item not in seen:
            seen.append(item)
    return seen


def _resolve_style_ref(
    style: str | None, explicit_ref: str | None
) -> tuple[str, str]:
    """Devuelve (ref_audio, ref_text). El estilo elige el clip; el neutral es
    el respaldo. Si el clip del estilo falta, cae a neutral sin romper."""
    if explicit_ref:
        path = Path(explicit_ref)
        return str(path), str(path.with_suffix(".txt"))
    for name in _style_candidates(style):
        candidate = REPO_REF_DIR / name
        if candidate.exists():
            return str(candidate), str(candidate.with_suffix(".txt"))
    # Ultimo recurso: el default configurado.
    return DEFAULT_REF, DEFAULT_REF_TEXT_FILE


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
    engine: Literal["f5_spanish", "chatterbox_latam", "f5_v1"] = "chatterbox_latam"
    ref_audio: Optional[str] = None
    ref_text: Optional[str] = None
    # "auto" (default) = el servidor detecta el estilo por contenido emocional
    # del texto. Valor explicito solo como override manual.
    style: Optional[str] = "auto"
    nfe_step: int = Field(default=24, ge=4, le=64)
    speed: float = Field(default=1.0, ge=0.5, le=1.5)
    exaggeration: float = Field(default=0.5, ge=0.0, le=1.0)
    watermark: bool = True
    max_chars: int = Field(default=700, ge=120, le=1500)


@app.get("/health")
def health() -> dict[str, Any]:
    cuda_free_mib: float | None = None
    try:
        import torch

        if torch.cuda.is_available():
            free, _total = torch.cuda.mem_get_info(0)
            cuda_free_mib = round(free / 1024 / 1024, 1)
    except Exception:
        cuda_free_mib = None
    return {
        "status": "ok",
        "python": sys.executable,
        "python_version": sys.version.split()[0],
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
        "cuda_free_mib": cuda_free_mib,
        "device": "cuda" if _cuda_usable() else "cpu",
        "torch_build": _torch_build(),
        "recommend": recommend_device(),
        "ref": DEFAULT_REF,
        "refs": {
            name: str(REPO_REF_DIR / name)
            for name in [
                STYLE_TO_REF["neutral"],
                STYLE_TO_REF["calmo"],
                STYLE_TO_REF["espontaneo"],
                STYLE_TO_REF["formal"],
                STYLE_TO_REF["irritado"],
                STYLE_TO_REF["riendo"],
            ]
        },
    }


@app.get("/recommend")
def recommend() -> dict[str, object]:
    """Primera vez / cambio de equipo: que modo conviene, sin adivinar."""
    return recommend_device()


@app.post("/synthesize")
async def synthesize(request: Request, synth_request: SynthesizeRequest) -> Response:
    _require_token(request)
    if not synth_request.text.strip():
        raise HTTPException(status_code=400, detail="text vacio")
    # Cola unitaria global: 1 síntesis a la vez en cualquier equipo. Si el
    # lock está tomado, espera hasta KIVA_SYNTH_QUEUE_S en vez de pelear CPU.
    # Sin esto, 2 requests paralelos duplican el tiempo de ambos.
    try:
        await asyncio.wait_for(_SYNTH_LOCK.acquire(), timeout=_SYNTH_QUEUE_TIMEOUT_S)
    except asyncio.TimeoutError as error:
        raise HTTPException(
            status_code=429,
            detail=f"Sintesis ocupada, reintenta en 30s (cola llena > {_SYNTH_QUEUE_TIMEOUT_S:.0f}s)",
        ) from error
    started_at = time.monotonic()
    try:
        return _synthesize_locked(synth_request, started_at)
    finally:
        _SYNTH_LOCK.release()


def _synthesize_locked(request: SynthesizeRequest, started_at: float) -> Response:
    # Estilo automatico por contenido emocional; override manual solo si el
    # request trae style explicito distinto de "auto".
    style = detect_style(request.text, request.style)
    # El estilo elige el clip; si el request trae ref explicito, manda ese.
    # El .txt hermano viaja solo: F5 lo necesita exacto, Chatterbox lo ignora.
    # Allowlist: ref_audio solo resuelve dentro de REPO_REF_DIR — cualquier
    # otra ruta local es rechazada (lectura arbitraria de archivos).
    style_ref_audio, style_ref_text = _resolve_style_ref(style, request.ref_audio)
    if request.ref_audio and not Path(style_ref_audio).resolve().is_relative_to(REPO_REF_DIR.resolve()):
        raise HTTPException(status_code=403, detail="ref_audio fuera del directorio de referencias permitido")
    ref_audio = style_ref_audio
    if not Path(ref_audio).exists():
        raise HTTPException(
            status_code=404,
            detail=f"Audio de referencia no encontrado: {ref_audio}. Graba segun docs/GUION_GRABACION.md",
        )
    ref_text = request.ref_text or _read_ref_text(style_ref_text)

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
        "X-KIVA-Ref": Path(ref_audio).name,
        "X-KIVA-Style": style,
        "X-KIVA-Watermark": "native" if request.engine == "chatterbox_latam" else ("perth" if watermark_applied else "none"),
        "X-KIVA-Chunks": str(len(parts)),
        "X-KIVA-QueueS": f"{time.monotonic() - started_at:.1f}",
    }
    return Response(content=buffer.getvalue(), media_type="audio/wav", headers=headers)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8020, log_level="info")
