"""
Kokoro-82M TTS Server — servidor mínimo para KIVA.
Corre en CPU (no necesita GPU). Latencia <100ms por oración.

Instalación:
    pip install kokoro soundfile flask
    python kokoro_server.py

Puerto: 8021 (el F5-TTS usa 8020)

Voces disponibles (español latino):
    ef_dora    — femenina
    em_alex    — masculina
    em_santa   — femenina alternativa
"""

from flask import Flask, request, send_file, jsonify
import io
import threading
import numpy as np

try:
    from kokoro import KPipeline
    pipeline = KPipeline(lang_code='es')  # español
    KOKORO_READY = True
except ImportError:
    pipeline = None  # sin esto, /health lanza NameError cuando kokoro falta
    KOKORO_READY = False
    print("ERROR: pip install kokoro soundfile")

app = Flask(__name__)

# Lock unitario: dos /tts en paralelo duplican el tiempo de ambos (CPU).
_SYNTH_LOCK = threading.Lock()

# CORS restringido: solo los orígenes de la app KIVA (dev + build file://).
ALLOWED_ORIGINS = {
    'http://localhost:5173', 'http://127.0.0.1:5173',
    'http://localhost:4193', 'http://127.0.0.1:4193',
    'http://localhost:4194', 'http://127.0.0.1:4194',
}

@app.after_request
def add_cors_headers(response):
    origin = request.headers.get('Origin', '')
    if origin in ALLOWED_ORIGINS:
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Vary'] = 'Origin'
        response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
    return response

@app.route('/tts', methods=['OPTIONS'])
def tts_options():
    return '', 204

@app.route('/tts', methods=['POST'])
def tts():
    if not KOKORO_READY:
        return jsonify({'ok': False, 'error': 'Kokoro not installed. pip install kokoro'}), 500

    # Lock unitario: dos /tts en paralelo duplican el tiempo de ambos (CPU).
    if not _SYNTH_LOCK.acquire(blocking=False):
        return jsonify({'ok': False, 'error': 'Sintesis ocupada, reintenta en unos segundos.'}), 429

    try:
        data = request.json or {}
        text = data.get('text', '').strip()
        voice = data.get('voice', 'ef_dora')
        speed = data.get('speed', 1.0)

        if not text:
            return jsonify({'ok': False, 'error': 'text is required'}), 400

        generator = pipeline(text, voice=voice, speed=speed)
        audio_chunks = []
        for result in generator:
            if hasattr(result, 'audio') and result.audio is not None:
                audio_chunks.append(result.audio.detach().cpu().numpy())

        if not audio_chunks:
            return jsonify({'ok': False, 'error': 'no audio generated'}), 500

        audio = np.concatenate(audio_chunks)

        # Normalize to prevent clipping
        max_val = np.abs(audio).max()
        if max_val > 1.0:
            audio = audio / max_val

        import scipy.io.wavfile as wavfile
        buf = io.BytesIO()
        wavfile.write(buf, 24000, audio)
        buf.seek(0)

        return send_file(buf, mimetype='audio/wav')
    except Exception as e:
        return jsonify({'ok': False, 'error': str(e)}), 500
    finally:
        _SYNTH_LOCK.release()


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'ok': KOKORO_READY and pipeline is not None, 'engine': 'Kokoro-82M', 'lang': 'es'})

if __name__ == '__main__':
    print('Kokoro TTS Server — puerto 8021 — CPU only')
    print('Voces: ef_dora (fem), em_alex (masc), em_santa (fem alt)')
    app.run(host='127.0.0.1', port=8021, threaded=True)
