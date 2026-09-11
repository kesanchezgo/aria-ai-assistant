import os from 'node:os'
import path from 'node:path'

export const EMBEDDING_DIMENSIONS = 384

export interface EmbeddingEngine {
  readonly dimensions: number
  readonly modelId: string
  embed(text: string): Promise<Float32Array>
  embedBatch(texts: string[]): Promise<Float32Array[]>
}

function l2Normalize(vec: Float32Array): Float32Array {
  let sum = 0
  for (let i = 0; i < vec.length; i += 1) sum += vec[i] * vec[i]
  const norm = Math.sqrt(sum)
  if (norm > 0) {
    for (let i = 0; i < vec.length; i += 1) vec[i] /= norm
  }
  return vec
}

/**
 * Deterministic feature-hashing embedder.
 * Production uses OnnxEmbedder; this keeps tests and CI offline, fast and
 * reproducible. L2-normalized bag of word + char-trigram hashes.
 */
export class HashingEmbedder implements EmbeddingEngine {
  readonly dimensions = EMBEDDING_DIMENSIONS
  readonly modelId = 'feature-hashing-v1'

  async embed(text: string): Promise<Float32Array> {
    return hashEmbed(text, this.dimensions)
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => hashEmbed(text, this.dimensions))
  }
}

function hashEmbed(text: string, dimensions: number): Float32Array {
  const vec = new Float32Array(dimensions)
  const add = (gram: string, weight: number): void => {
    let h = 2166136261
    for (let i = 0; i < gram.length; i += 1) {
      h ^= gram.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    const idx = (h >>> 0) % dimensions
    const sign = (h & 1) === 0 ? 1 : -1
    vec[idx] += sign * weight
  }
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  for (const word of words) {
    add(word, 1)
    if (word.length > 3) {
      for (let i = 0; i + 3 <= word.length; i += 1) add(word.slice(i, i + 3), 0.5)
    }
  }
  return l2Normalize(vec)
}

interface EmbeddingTensor {
  data: Float32Array
  dims: readonly number[]
}

type FeatureExtractionPipeline = (
  texts: string | string[],
  options: Record<string, unknown>,
) => Promise<EmbeddingTensor>

/**
 * ONNX Runtime embedder: quantized all-MiniLM-L6-v2, 384 dims, 100% local
 * CPU inference, zero external API calls. Weights cache in ~/.aria/models.
 * Refs: Wang et al., "MiniLM", NeurIPS 2020; Reimers & Gurevych, 2019.
 */
export class OnnxEmbedder implements EmbeddingEngine {
  static readonly MODEL_ID = 'Xenova/all-MiniLM-L6-v2'
  readonly dimensions = EMBEDDING_DIMENSIONS
  readonly modelId: string
  private readonly extract: FeatureExtractionPipeline

  private constructor(modelId: string, extract: FeatureExtractionPipeline) {
    this.modelId = modelId
    this.extract = extract
  }

  static async create(modelId: string = OnnxEmbedder.MODEL_ID): Promise<OnnxEmbedder> {
    const tf = await import('@huggingface/transformers')
    tf.env.cacheDir = path.join(os.homedir(), '.aria', 'models')
    tf.env.allowLocalModels = false
    const pipeline = await tf.pipeline('feature-extraction', modelId, { dtype: 'q8' })
    return new OnnxEmbedder(modelId, pipeline as unknown as FeatureExtractionPipeline)
  }

  async embed(text: string): Promise<Float32Array> {
    const out = await this.extract(text, { pooling: 'mean', normalize: true })
    const vec = new Float32Array(out.data)
    if (vec.length !== this.dimensions) {
      throw new Error(`Unexpected embedding dimensions: ${String(vec.length)} (expected ${String(this.dimensions)})`)
    }
    return vec
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return []
    const out = await this.extract(texts, { pooling: 'mean', normalize: true })
    const rows = out.dims[0] ?? texts.length
    const cols = out.dims[1] ?? this.dimensions
    const result: Float32Array[] = []
    for (let i = 0; i < rows; i += 1) result.push(new Float32Array(out.data.subarray(i * cols, (i + 1) * cols)))
    return result
  }
}

/** ONNX first; deterministic hashing fallback keeps the engine usable offline. */
export async function createDefaultEmbedder(preferOnnx = true): Promise<EmbeddingEngine> {
  if (preferOnnx) {
    try {
      return await OnnxEmbedder.create()
    } catch (error) {
      console.warn('[hocma] ONNX embedder unavailable, using hashing fallback:', error)
    }
  }
  return new HashingEmbedder()
}
