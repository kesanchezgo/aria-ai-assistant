# Pipeline Implementation & Runtime Engine

Este documento define la orquestación del ciclo de ejecución, poda dinámica y despacho de llamadas para el motor del asistente.

## 1. Algoritmo de Turno y Token Budgeting

El ensamblador de contexto opera bajo un presupuesto estricto de tokens ($B_{\text{max}}$). La asignación se distribuye de forma determinista:

$$B_{\text{max}} = B_{\text{sys}} + B_{\text{profile}} + B_{\text{retrieval}} + B_{\text{history}} + B_{\text{generation}}$$

Donde las cuotas por defecto para una ventana de 32k tokens son:
* $B_{\text{sys}} + B_{\text{profile}} \le 2,000$ tokens.
* $B_{\text{retrieval}} \le 4,000$ tokens (memorias L2 recuperadas).
* $B_{\text{generation}} \ge 4,000$ tokens reservados para el output del LLM.
* $B_{\text{history}} \le 22,000$ tokens (memoria de trabajo L0).

## 2. Pseudocódigo del Bucle Principal del Agente

```typescript
interface ExecutionContext {
  sessionId: string;
  projectId: string;
  history: Message[];
  tokenBudget: number;
}

async function runAgentTurn(userPrompt: string, ctx: ExecutionContext): Promise<string> {
  // 1. Extraer entidades y generar embedding de la consulta
  const queryVector = await onnxEmbeddingEngine.embed(userPrompt);
  
  // 2. Recuperación híbrida L2 (BM25 + sqlite-vec vía Reciprocal Rank Fusion)
  const relevantMemories = await hybridSearch(userPrompt, queryVector, {
    projectId: ctx.projectId,
    limit: 5
  });

  // 3. Ensamblar System Prompt dinámico
  const systemPrompt = await buildSystemPrompt({
    profile: await db.getUserProfile(),
    injectedMemories: relevantMemories,
    activeDate: new Date().toISOString()
  });

  // 4. Compactar historial L0 si excede el umbral de seguridad
  const prunedHistory = pruneHistory(ctx.history, ctx.tokenBudget);
  prunedHistory.push({ role: "user", content: userPrompt });

  let activeMessages = [{ role: "system", content: systemPrompt }, ...prunedHistory];

  // 5. Bucle de resolución de Tools
  while (true) {
    const completion = await llmClient.chat({
      messages: activeMessages,
      tools: registeredTools,
      tool_choice: "auto"
    });

    const responseMsg = completion.message;
    activeMessages.push(responseMsg);

    if (!responseMsg.tool_calls || responseMsg.tool_calls.length === 0) {
      // Registrar interacción en L0 e inferir consolidación asíncrona en L2
      backgroundTaskQueue.push(() => consolidateEpisodicMemory(userPrompt, responseMsg.content));
      return responseMsg.content;
    }

    for (const toolCall of responseMsg.tool_calls) {
      const result = await toolDispatcher.execute(toolCall.function.name, toolCall.function.arguments);
      
      activeMessages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: JSON.stringify(result)
      });
    }
  }
}
