#!/bin/bash
# Serve the ATLAS System 1 model locally via llama.cpp (Metal GPU).
# Localhost only — no data leaves the machine. Idempotent: re-running while
# it's already up just reports the existing server.
set -e

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODEL="${ATLAS_MODEL_FILE:-$REPO_DIR/data/models/Qwen2.5-14B-Instruct-Q4_K_M.gguf}"
PORT="${ATLAS_MODEL_PORT:-8081}"
CTX="${ATLAS_CTX:-8192}"
ALIAS="Qwen2.5-14B-Instruct-Q4_K_M"

if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "✓ A server is already listening on 127.0.0.1:$PORT — nothing to do."
  exit 0
fi

if [ ! -f "$MODEL" ]; then
  echo "✗ Model file not found: $MODEL"
  echo "  Download still running? Check: ls -la $REPO_DIR/data/models/"
  exit 1
fi

command -v llama-server >/dev/null 2>&1 || { echo "✗ llama-server not found (brew install llama.cpp)"; exit 1; }

echo "▶ Serving $(basename "$MODEL") on 127.0.0.1:$PORT (ctx=$CTX, Metal GPU)…"
# -ngl 99 offloads all layers to Metal. --host 127.0.0.1 = localhost only.
exec llama-server \
  -m "$MODEL" \
  --host 127.0.0.1 --port "$PORT" \
  -c "$CTX" -ngl 99 \
  --alias "$ALIAS"
