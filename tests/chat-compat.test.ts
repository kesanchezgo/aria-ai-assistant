import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildChatRequestBody,
  isResponsesEndpoint,
  normalizeChatResponseData,
  toChatMessages,
} from '../src/aria-redesign/electron/main/chatCompat'

test('endpoint classification', () => {
  assert.equal(isResponsesEndpoint('responses'), true)
  assert.equal(isResponsesEndpoint(''), true)
  assert.equal(isResponsesEndpoint('chat/completions'), false)
  assert.equal(isResponsesEndpoint('v1/chat/completions'), false)
})

test('instructions become a system message only for completions', () => {
  const messages = toChatMessages('Eres KIVA', [
    { role: 'user', content: [{ type: 'input_text', text: 'hola' }] },
    { role: 'assistant', content: 'que tal' },
    { role: 'function_call', content: 'ignored' },
  ])
  assert.deepEqual(messages, [
    { role: 'system', content: 'Eres KIVA' },
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: 'que tal' },
  ])
})

test('request body matches the wire shape of the endpoint', () => {
  const responses = buildChatRequestBody('m1', 'responses', 'instr', [{ role: 'user', content: 'hi' }])
  assert.equal(responses.body.instructions, 'instr')
  assert.ok(Array.isArray(responses.body.input))
  assert.equal(responses.body.messages, undefined)

  const completions = buildChatRequestBody('m1', 'chat/completions', 'instr', [{ role: 'user', content: 'hi' }])
  assert.equal(completions.body.instructions, undefined)
  assert.deepEqual(completions.body.messages, [
    { role: 'system', content: 'instr' },
    { role: 'user', content: 'hi' },
  ])
})

test('completions responses normalize into the responses shape', () => {
  const normalized = normalizeChatResponseData('chat/completions', {
    choices: [{ message: { role: 'assistant', content: 'Hola, soy Kiva.' } }],
  })
  assert.equal(normalized.output_text, 'Hola, soy Kiva.')
  const output = normalized.output as Array<{ content: Array<{ text: string }> }>
  assert.equal(output[0].content[0].text, 'Hola, soy Kiva.')

  const passthrough = { output_text: 'ya viene shaped' }
  assert.equal(normalizeChatResponseData('responses', passthrough), passthrough)
})
