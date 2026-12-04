"""Monta o index.html do site (GitHub Pages) a partir do código exportado pelo painel do claude.ai.

Uso: python3 -I montar_index.py <fonte_exportada.html> <saida/index.html>

- Insere no <head> o Firebase (SDK compat), a configuração e o adaptador sanbox-runtime.js.
- Remove scripts da plataforma do claude.ai que possam ter vindo na exportação.
- Confere se o código do painel está completo antes de gravar.
"""
import re
import sys

FIREBASE = "10.14.1"
CABECA = (
    '<meta name="robots" content="noindex,nofollow">'
    f'<script src="https://www.gstatic.com/firebasejs/{FIREBASE}/firebase-app-compat.js"></script>'
    f'<script src="https://www.gstatic.com/firebasejs/{FIREBASE}/firebase-auth-compat.js"></script>'
    f'<script src="https://www.gstatic.com/firebasejs/{FIREBASE}/firebase-firestore-compat.js"></script>'
    '<script src="firebase-config.js"></script>'
    '<script src="sanbox-runtime.js"></script>'
)
PLATAFORMA = re.compile(
    r'<script\b[^>]*\bsrc="[^"]*(?:claude\.ai|claudeusercontent|anthropic)[^"]*"[^>]*>\s*</script>',
    re.I,
)


def montar(fonte: str) -> str:
    if not fonte.lstrip().lower().startswith("<!doctype"):
        fonte = "<!doctype html>" + fonte
    fonte, n_plat = PLATAFORMA.subn("", fonte)
    # bloco que o claude.ai injeta na página ao abrir (não faz parte do painel)
    fonte, n_rt = re.subn(r"<!-- frame-runtime -->.*?<!-- /frame-runtime -->", "", fonte, count=1, flags=re.S)
    n_plat += n_rt
    m = re.search(r"<head[^>]*>", fonte, re.I)
    if not m:
        raise SystemExit("ERRO: <head> não encontrado no código exportado")
    saida = fonte[: m.end()] + CABECA + fonte[m.end():]
    # conferência: o código do painel precisa estar inteiro
    for marca in ("'use strict'", "async function boot()", "boot();", "</script>", "</html>"):
        if marca not in saida:
            raise SystemExit(f"ERRO: marca ausente no código exportado: {marca}")
    if "window.claude.use" not in saida:
        raise SystemExit("ERRO: o código exportado não usa window.claude.use")
    print(f"ok: {len(saida):,} caracteres; scripts da plataforma removidos: {n_plat}")
    return saida


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as f:
        html = montar(f.read())
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(html)
