# Combo 2X — Codex Desktop Edition (Open Source)

Cliente desktop open-source no estilo Codex com barra lateral dedicada, seletor visual de temas e partículas animadas, player integrado do Spotify sincronizado ao tema ativo e suporte aos modelos GPT/Codex via Responses API (`http` SSE).

## Download da Release (`v2.4.6`)
- Executável Windows (`ComboStore.Codex.exe`): **[GitHub Releases v2.4.6](https://github.com/iago2024/codex-combostore/releases/download/v2.4.6/ComboStore.Codex.exe)**
- Aplicativo Android (`ComboStore-Codex.apk`): **[GitHub Releases v2.4.6](https://github.com/iago2024/codex-combostore/releases/download/v2.4.6/ComboStore-Codex.apk)** ([espelho no repo](https://github.com/iago2024/codex-combostore/raw/main/release/ComboStore-Codex.apk))
- Veja também [release/DOWNLOAD.md](./release/DOWNLOAD.md) para instruções detalhadas de instalação e uso.

## Recursos principais
- **Interface estilo Codex**: rail de navegação lateral esquerda (`CodexIconRail`), barra fixa de sessões/projetos e seletor rápido de computador/projeto acima do composer.
- **14 Temas UIX + Partículas Contínuas (`Estilo e fundo`)**:
  - `Azul Abissal`, `Cinza Titânio`, `Aurora Moderna`, `Cyber Neon`, `Terminal Matrix`, `Console Âmbar`, `Glitch Digital`, `Cósmico`, `Cyberpunk 2077`, `Crimson Samurai`, `Emerald Phantom`, `Obsidian Gold`, `Arctic Ice` e `Tokyo Night`.
  - Partículas contínuas inclusive dentro das sessões ativas, logo centralizada com recoloração automática, modo de fundo (`Animado`, `Só cores`, `Nenhum`) e chuva Matrix.
- **Painel UIX // Telemetria**: painel cyberpunk de consumo de tokens e custo na barra lateral esquerda, mantendo o topo direito limpo apenas com o player do Spotify.
- **Jailbreaks da Comunidade + Reset Diário**: botão **Jailbreaks** ao lado de **Reset Diário** com busca e filtros (`Recentes`, `Melhor avaliados`, `Mais vistos`) aplicando o prompt selecionado no lugar do Combo 2X.
- **Spotify Player integrado**: acompanha automaticamente as cores do tema selecionado.
- **Transporte HTTP SSE (`transport: "http"`)**: estabilidade em endpoints `/v1/responses` sem quedas de WebSocket (`1013`), além de suporte a **Kafox** (`Ergo 1.0 (Free)`, `GLM-4.5 Flash (Free)`), DeepSeek, HY4, Step 5 e Nvidia Kimi K3.1 Pro, com botão integrado **Instalar WARP** caso o Cloudflare WARP não esteja instalado.
- **Navegador Brave + Marketplace de Plugins (MCP & Skills)**: painel lateral do navegador integrado com Brave Search seguindo as cores do tema ativo, e Marketplace com servidores MCP + pacotes de skills (`Segurança & RE`, `Busca & Web`, `Código & Git`, `Dados & DB`, `Automação`).

## Como usar Khaos Pentester Agent e Cassandra Agent

### 1. Khaos Pentester Agent (`MCP · 175 tools`)
1. Clone o repositório e suba o backend (requer Docker Desktop + Node.js 20+):
   ```powershell
   git clone https://github.com/henriqqw/Khaos-Pentester-Agent.git
   cd Khaos-Pentester-Agent
   .\setup.ps1
   docker compose up -d
   cd mcp
   npm install && npm run build
   ```
2. No **ComboStore Codex**, clique no ícone **Plugins & Marketplace** na barra lateral esquerda.
3. Vá na categoria **Segurança & RE**, clique em **Conectar** no card **Khaos Pentester Agent**, confirme a URL da API (`http://127.0.0.1:8080`) e clique em **Salvar**.
4. O servidor MCP (`mcp/dist/index.js`) e as skills em `.agents/skills` são registrados automaticamente em `opencode.json`. Se o backend já estiver rodando, as 175 ferramentas ficam disponíveis na sessão.

### 2. Cassandra Agent (`Mythos 5.2 · 100+ Skills`)
1. Tenha o pacote `cassandra-skill` disponível localmente (por padrão configurado em `E:\DOWNLOAD\cassandra-agent-main (1)\cassandra-agent-main\cassandra-skill`, ou copie as pastas com `SKILL.md` para `%APPDATA%\OpenCode\xdg-config\opencode\skills`).
2. No **ComboStore Codex**, abra **Plugins & Marketplace** -> categoria **Segurança & RE** -> clique em **Conectar** no card **Cassandra Agent (Mythos 5.2)**.
3. O gerenciador cria automaticamente junctions de todas as skills (engenharia reversa, game security, anti-debug bypass, red team, scanners e verifiers) dentro de `xdg-config/opencode/skills`.
4. Abra uma nova sessão para carregar todas as skills conectadas. Você pode pausar ou remover a qualquer momento pela aba **Conectados**.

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
