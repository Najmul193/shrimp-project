# Sundarban Blue Seafoods – Operations Management System

Web application for buyer orders, raw-material receiving and QC, cold rooms, traceability and management reporting. Requirements: `../BRD_Sundarban_Blue_Seafoods.pdf`.

## Run

```
cd ~/shrimp/operations-system
npm install      # first time only
npm start        # open http://localhost:3000
npm test         # business-rule checks
```

## AI services

- **Ask AI** uses a local model on this Mac through Ollama (`qwen3:8b` by default). Ollama must be running (`ollama serve`). Change the model with `LOCAL_MODEL=<name> npm start`.
- **Buyer Orders, Read email with AI** uses Claude (`claude-opus-5-5`) when credentials are set (`ant auth login` or `ANTHROPIC_API_KEY`); otherwise the local model; otherwise built-in rules.

The data on screen is sample data stored in the browser; "Reset data" in the sidebar restores it.
