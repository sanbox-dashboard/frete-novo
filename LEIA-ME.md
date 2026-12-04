# Sanbox Logística — site do painel (GitHub Pages + Firebase)

Painel de conciliação de frete e monitoramento de entregas da Sanbox.
Endereço: https://sanbox-dashboard.github.io/frete-novo/

## Arquivos
| Arquivo | O que é |
|---|---|
| `painel.html` | Código do painel (cópia mestre; o mesmo publicado no claude.ai) |
| `index.html` | Página do site: `painel.html` + Firebase + adaptador (gerado por `ferramentas/montar_index.py`) |
| `sanbox-runtime.js` | Adaptador: liga o painel ao Firebase (base de dados, login Google, anexos, downloads) |
| `firebase-config.js` | Identificação do projeto Firebase `sanbox-logistica` (não é senha) |
| `firestore.rules` | Regras de acesso da base (colar em Firestore › Regras) |

## Acesso
- Login com conta Google. Só entra quem está na coleção `acesso` do Firestore (documento = e-mail em minúsculas, campo `papel`: `leitura`, `edicao` ou `admin`).
- Quem cadastra os acessos: admin (Rafaele), no console do Firebase.
- Nenhuma senha, token ou chave secreta fica neste repositório.

## Atualização
Toda alteração do painel é feita na cópia mestre (`painel.html`), publicada no claude.ai e enviada para cá no mesmo passo, com a versão e o resumo da mudança na mensagem do commit.
