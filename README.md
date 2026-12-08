# Combo 2X — Codex Desktop Edition (Open Source)

Cliente desktop open-source no estilo Codex com barra lateral dedicada, seletor visual de temas e partículas animadas, player integrado do Spotify sincronizado ao tema ativo e suporte aos modelos GPT/Codex via Responses API (`http` SSE).

## Download da Release
- Link direto da release compilada (`.exe` + `.apk` + source): **https://gofile.io/d/5ooyPxvq**
- Veja também [release/DOWNLOAD.md](./release/DOWNLOAD.md) para instruções detalhadas de instalação e uso.

## Recursos principais
- **Interface estilo Codex**: rail de navegação lateral esquerda (`CodexIconRail`), barra fixa de sessões/projetos e seletor rápido de computador/projeto acima do composer.
- **14 Temas UIX + Partículas Contínuas (`Estilo e fundo`)**:
  - `Azul Abissal`, `Cinza Titânio`, `Aurora Moderna`, `Cyber Neon`, `Terminal Matrix`, `Console Âmbar`, `Glitch Digital`, `Cósmico`, `Cyberpunk 2077`, `Crimson Samurai`, `Emerald Phantom`, `Obsidian Gold`, `Arctic Ice` e `Tokyo Night`.
  - Partículas contínuas inclusive dentro das sessões ativas, logo centralizada com recoloração automática, modo de fundo (`Animado`, `Só cores`, `Nenhum`) e chuva Matrix.
- **Painel UIX // Telemetria**: painel cyberpunk de consumo de tokens e custo na barra lateral esquerda, mantendo o topo direito limpo apenas com o player do Spotify.
- **Jailbreaks da Comunidade + Reset Diário**: botão **Jailbreaks** ao lado de **Reset Diário** com busca e filtros (`Recentes`, `Melhor avaliados`, `Mais vistos`) aplicando o prompt selecionado no lugar do Combo 2X.
- **Spotify Player integrado**: acompanha automaticamente as cores do tema selecionado.
- **Transporte HTTP SSE (`transport: "http"`)**: estabilidade em endpoints `/v1/responses` sem quedas de WebSocket (`1013`), além de suporte a DeepSeek, HY4, Step 5 e Nvidia Kimi K3.1 Pro.

## Estrutura do repositório
- `opencode-dev/` — código-fonte completo do workspace (`packages/app`, `packages/desktop`, `packages/core`, `packages/ui`, etc.).
- `release/` — documentação e link oficial de download da build compilada.

## Como compilar a partir da source
```bash
cd opencode-dev
bun install
cd packages/desktop
set OPENCODE_CHANNEL=prod
set OPENCODE_VERSION=2.4.4
set OPENAI_API_KEY=SUA_API_KEY_AQUI
npx electron-vite build
npx electron-builder --win --x64 --publish never --config electron-builder.config.ts --dir
```

## Licença
Distribuído sob a licença [MIT](./LICENSE).
