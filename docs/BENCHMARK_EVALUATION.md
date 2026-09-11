# Empirical Evaluation & Benchmarking Protocol

Este protocolo detalla los experimentos reproducibles para el artículo científico a enviar a Scopus.

## 1. Conjunto de Datos Sintético de Validación (DS-Mem500)

Se construye un dataset de pruebas compuesto por 500 instancias controladas divididas en 4 clases:

1. **Temporal Horizon (150 casos):** Consultas que requieren discernir entre dos versiones de un snippet de código separadas por marcas de tiempo artificiales ($T_1 < T_2$).
2. **Causal Contradiction (150 casos):** Tareas donde una directriz explícita del usuario contradice una instrucción previa.
3. **Needle in Haystack Code Recovery (100 casos):** Localización de una función específica dentro de 200 commits simulados almacenados en L3.
4. **General Abstract Profile (100 casos):** Preguntas de razonamiento conceptual que evalúan adherencia al perfil del usuario.

## 2. Baselines de Comparación

El rendimiento de la arquitectura HOCMA se contrasta contra:
* **Baseline A (Vanilla RAG):** Búsqueda vectorial plana sin noción temporal ni diferenciación de estados.
* **Baseline B (MemGPT / Letta Pattern):** Arquitectura de memoria jerárquica con paginación genérica sin grafo causal de reemplazo.
* **Baseline C (Full Context Window):** Inyección de la totalidad del historial sin poda ni compresión (límite superior de coste y latencia).

## 3. Fórmulas de Evaluación

### Precisión Temporal-Causal (TC-Acc)
$$\text{TC-Acc} = \frac{1}{N} \sum_{i=1}^{N} \mathbb{I}(\hat{v}_i = v_i^*)$$
Donde $\mathbb{I}$ es la función indicadora, $\hat{v}_i$ es la versión seleccionada por el modelo y $v_i^*$ es la versión semánticamente vigente.

### Relative Token Efficiency (RTE)
$$\text{RTE} = \frac{\text{Tokens}_{\text{Vanilla RAG}} - \text{Tokens}_{\text{HOCMA}}}{\text{Tokens}_{\text{Vanilla RAG}}} \times 100$$
