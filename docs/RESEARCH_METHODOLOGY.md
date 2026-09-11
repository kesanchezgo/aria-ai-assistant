# Research Outline for Scopus Q1/Q2 Submission

## 1. Título Tentativo
*A Hybrid Dual-Tier Cognitive Architecture for Stateful AI Assistants: Balancing Semantic Abstraction with Bit-Level Episodic Retention.*

## 2. Definición del Gap Científico
* **Problema en SOTA:** Los sistemas de RAG tradicionales colapsan ante consultas que exigen razonamiento temporal (*"¿por qué cambiamos esto hace 3 semanas?"*) y sufren degradación de atención (*Needle in a Haystack*) cuando se satura el contexto con artefactos sintácticos extensos (código, logs).
* **Propuesta:** Introducción de un grafo de causalidad temporal desacoplado de la memoria vectorial semántica, asistido por un almacén forense inmutable de nivel L3.

## 3. Marco Experimental y Métricas
Para validar la arquitectura con rigor empírico frente a arquitecturas basales (Vanilla RAG y MemGPT/Letta estándar):

1. **Precisión Temporal-Causal (TC-Acc):** Porcentaje de respuestas correctas que identifican el orden de reemplazo de decisiones obsoletas vs. vigentes.
2. **Fidelidad Forense de Recuperación (FFR):** Distancia de edición (Levenshtein) entre fragmentos de código/logs recuperados desde L3 vs. la verdad terreno (ground truth).
3. **Eficiencia de Contexto:** Ratio de reducción de tokens consumidos en el prompt frente al desempeño en tareas de programación (Token Consumption / Success Rate).
4. **Resistencia a Alucinaciones en Contradicciones:** Evaluación mediante dataset sintético de 500 pares de decisiones contradictorias espaciadas en el tiempo.

## 4. Revistas Objetivo
* *IEEE Transactions on Knowledge and Data Engineering (TKDE)* (Q1)
* *ACM Transactions on Computer Systems (TOCS)* / *ACM TOIS* (Q1)
* *Expert Systems with Applications* (Q1)
* *Journal of Systems and Software* (Q2)
