[
  {
    "type": "function",
    "function": {
      "name": "log_episodic_memory",
      "description": "Registra una nueva decisión técnica, refactor o evento clave en la memoria a largo plazo.",
      "parameters": {
        "type": "object",
        "properties": {
          "project_id": { "type": "string", "description": "Identificador del proyecto actual" },
          "category": { "type": "string", "enum": ["architecture", "bugfix", "code_snippet", "decision"] },
          "summary": { "type": "string", "description": "Resumen conciso y autosuficiente del evento o solución" },
          "rationale": { "type": "string", "description": "Por qué se tomó esta decisión o qué problema resuelve" },
          "supersedes_id": { "type": "string", "description": "ID del registro anterior si esta decisión reemplaza una previa" }
        },
        "required": ["project_id", "category", "summary"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "update_user_preference",
      "description": "Actualiza o almacena una regla o hecho permanente sobre el usuario extraído explícitamente.",
      "parameters": {
        "type": "object",
        "properties": {
          "category": { "type": "string", "description": "Área (ej: backend, formatting, git_workflow)" },
          "key_name": { "type": "string", "description": "Identificador único de la regla" },
          "fact_value": { "type": "string", "description": "La regla o preferencia exacta aprendida" }
        },
        "required": ["category", "key_name", "fact_value"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "search_forensic_store",
      "description": "Recupera volcados exactos de logs, código histórico o trazas de compilación almacenadas en el nivel inmutable L3.",
      "parameters": {
        "type": "object",
        "properties": {
          "start_date": { "type": "string", "description": "Fecha inicial ISO 8601 (YYYY-MM-DD)" },
          "end_date": { "type": "string", "description": "Fecha final ISO 8601 (YYYY-MM-DD)" },
          "file_path": { "type": "string", "description": "Ruta de archivo relacionada si aplica" },
          "query": { "type": "string", "description": "Término exacto, ID de error o función a buscar" }
        },
        "required": ["query"]
      }
    }
  }
]
