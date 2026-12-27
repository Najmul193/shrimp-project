# shrimp-project

Requirement analysis and AI-powered prototype for **Sundarban Blue Seafoods Ltd.**, a shrimp processor and exporter in Khulna, Bangladesh.

| File | What it is |
|---|---|
| `Shrimp_Exporter_Requirement_Analysis.pdf` | The case study brief |
| `BRD_Sundarban_Blue_Seafoods.pdf` | Business Requirements Document |
| `System_Diagram.pdf` | One-page system overview (source: `system-diagram.html`) |
| `operations-system/` | Working prototype (Node.js) |

## Run the prototype

```
cd operations-system
npm install
npm start        # http://localhost:3000
npm test         # business-rule checks
```

AI: buyer-email reading uses Claude when `ANTHROPIC_API_KEY` is set, otherwise a local model through Ollama (`qwen3:8b`), otherwise built-in rules. See `operations-system/README.md`.
