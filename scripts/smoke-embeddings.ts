/* Smoke test: verifies the local ONNX embedding stack (downloads the model
 * on first run, caches in ~/.aria/models) and prints pairwise similarity. */
import { OnnxEmbedder } from '../src/aria-redesign/electron/memory/embeddings'

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i]
  return dot
}

async function main(): Promise<void> {
  const embedder = await OnnxEmbedder.create()
  console.log(`model: ${embedder.modelId}, dims: ${String(embedder.dimensions)}`)
  const texts = [
    'we decided to use Valkey for the session cache',
    'the session cache now runs on Valkey instead of Redis',
    'birthday dinner with the family on Saturday',
  ]
  const vectors = await embedder.embedBatch(texts)
  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      console.log(`sim(${String(i)},${String(j)}) = ${cosine(vectors[i], vectors[j]).toFixed(4)}`)
    }
  }
  console.log('smoke ok')
}

main().catch((error) => {
  console.error('smoke failed:', error)
  process.exit(1)
})
