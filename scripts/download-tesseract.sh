#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "$0")/.." && pwd)"
vendor_dir="$project_dir/vendor"
version="5.1.1"
mkdir -p "$vendor_dir/lang-data"

curl --fail --location --silent --show-error "https://unpkg.com/tesseract.js@${version}/dist/tesseract.min.js" -o "$vendor_dir/tesseract.min.js"
curl --fail --location --silent --show-error "https://unpkg.com/tesseract.js@${version}/dist/worker.min.js" -o "$vendor_dir/worker.min.js"
curl --fail --location --silent --show-error "https://unpkg.com/tesseract.js-core@${version}/tesseract-core.wasm.js" -o "$vendor_dir/tesseract-core.wasm.js"
curl --fail --location --silent --show-error "https://tessdata.projectnaptha.com/4.0.0/rus.traineddata.gz" -o "$vendor_dir/lang-data/rus.traineddata.gz"

echo "Downloaded local Tesseract.js ${version} assets into ${vendor_dir}"
