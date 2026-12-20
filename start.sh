#!/usr/bin/env sh
set -eu
mkdir -p data
echo "Starting Blood Bridge on http://localhost:${PORT:-3000} ..."
exec node backend/server.js
