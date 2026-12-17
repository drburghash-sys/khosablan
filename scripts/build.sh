#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
rm -rf dist
mkdir -p dist/.openai dist/server dist/drizzle
if [[ -f .openai/hosting.json ]]; then cp .openai/hosting.json dist/.openai/hosting.json; else printf '{"d1":"DB"}\n' > dist/.openai/hosting.json; fi
cp drizzle/*.sql dist/drizzle/
node --input-type=module <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
import {CARDS} from './worker/cards.js';
const page=readFileSync('index.html','utf8');
let server=readFileSync('worker/index.js','utf8').replace(/^import .*\n/gm,'');
writeFileSync('dist/server/index.js','const CARDS='+JSON.stringify(CARDS)+';\nconst PAGE='+JSON.stringify(page)+';\n'+server);
JS
echo "Built Worker and migration"
