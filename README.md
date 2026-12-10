# Vigia

App desktop (Windows) para rodar até 4 contas do [pokeidle.io](https://pokeidle.io) ao mesmo tempo, com monitoramento,
alertas, lives para pontos de canal e ferramentas de PvP. **Só observa e sugere:** nunca joga nem age por você. A única
coisa que ele pede ao jogo é o histórico de preços do mercado, quando você clica em "buscar" na Calculadora (com freio:
no máximo 1 pedido a cada 3 s e a mesma espécie só a cada 30 s).

## Instalar (para quem só usa)

Baixe o `Vigia-Setup-x.y.z.exe` em [Releases](https://github.com/Ellifas/Vigia/releases) e abra. Instala só para o seu
usuário (sem administrador), cria atalhos e **se atualiza sozinho**: procura versão nova ao abrir e a cada 4 h, baixa em
segundo plano, avisa e reinicia para instalar (espera você sair do jogo se o modo jogo estiver ligado). Contas, lives e
histórico ficam em `%APPDATA%\Vigia` e continuam depois de atualizar ou desinstalar.
O instalador não é assinado: o Windows pode mostrar "O Windows protegeu o computador" → "Mais informações" → "Executar assim mesmo".

## Rodar pelo código (para quem desenvolve)

- Dois cliques em `Vigia.vbs` (compila em segundo plano e abre sem janela de CMD), ou
- `npm run dev` (desenvolvimento, com recarga automática da interface)
- `npm run pacote`: gera o instalador e deixa uma cópia como **`Instalar Vigia.exe`** na pasta principal do projeto (não vai para o git).

### Publicar uma versão

1. Suba o `version` no `package.json` (ex.: `0.2.0`) e faça commit.
2. `git tag v0.2.0 && git push origin main --tags`
3. O GitHub Actions (`.github/workflows/release.yml`) compila e publica a Release; quem tem o Vigia instalado recebe sozinho.

### Consumo

A cada 5 min o Vigia grava em `%APPDATA%\Vigia\consumo.json` quanto cada parte gastou (cada conta, cada live, a interface,
o vídeo/GPU), com a última hora guardada. É a base para decidir o que otimizar.

### Atalhos e bandeja

- **`Ctrl + Shift + L`**: abre ou fecha a janela de **logs em tempo real** (funciona em qualquer tela, inclusive com foco dentro do jogo; `Esc` também fecha). Também disponível no menu da bandeja.
- **Botão fechar (`X`)**: minimiza o Vigia para a bandeja (ícone da pokébola perto do relógio) mantendo as contas rodando. Um aviso explica esse comportamento e oferece **"Sair de verdade"** ou **"Nunca mais mostrar este aviso"** (reajustável em *Ajustes → Monitor*).

## O que tem

| Aba | O que faz |
| --- | --- |
| Contas | Até 4 contas, cada uma com login/cookies/cache próprios. Grade ou principal + miniaturas. Abas não dormem (minimizado ou na bandeja). **Modo desempenho:** o jogo roda mas não é desenhado; mostra um print a cada N s (clique para ver ao vivo). |
| Lives | Twitch/Kick mudas, 160p na Twitch, só o vídeo no quadro. Um login por plataforma (botão "Entrar na Twitch/Kick") vale para todas. Dá play sozinho, passa pelo aviso de conteúdo, resgata o baú de bônus, recarrega se travar. Feito para 12+ ao mesmo tempo. **Canal fora do ar não abre página** (custo zero): o verificador (`src/main/verificador.ts`) checa a cada N min (Twitch: página pública do canal; Kick: player público escondido por ~3 s) e só abre o player quando o canal entra; fecha quando a live acaba. "Importar do IdleDeck" traz os canais de lá (abas, canais fixos, histórico das lives; nunca os arquivos de contas). Mostra os **streamers oficiais do jogo** (lista que o servidor manda, com quem está ao vivo); clicar num streamer nas listas "Twitch/Kick ao vivo" de dentro do jogo abre a live aqui. Modo **Seguir os oficiais ao vivo**: abre/fecha sozinho até N por plataforma. |
| PvP | Tier list, times e posições dos top players, mapa de calor ponderado por espécie e montador de time com importação automática das suas contas, detecção de composição fechada no Top e sugestão de casas exatas ponderadas pela qualidade dos jogadores. |
| Mercado | Repassa os avisos de preço de favoritos que o servidor do jogo envia (`mercado.favPreco`) para Windows/Discord/Telegram. |
| Agente | Chat local (via Claude Code) para avaliar compras contra o mercado observado e analisar o histórico de PvP das suas contas. |
| Painel | Estado de cada conta, horas online, quedas, recuperações automáticas, memória/CPU e log de eventos. |
| Ajustes | Contas, desempenho, modo jogo, lives, alertas (Windows, som, Discord, Telegram), recarga automática, aviso ao minimizar para a bandeja e textos vigiados. |

## Como funciona por dentro

- **Electron + React + TypeScript** (`electron-vite`).
- Cada conta é um `<webview>` com partição persistente (`persist:conta-<id>`). Lives usam `persist:live-twitch` / `persist:live-kick`.
- Camadas fora da tela (outra aba, minimizado, bandeja) ficam com `visibility:hidden`: não desenham, mas timers e conexões seguem (medido: CPU 2,3% → 0,2% por conta).
- O monitor (`src/main/monitor.ts`) usa o protocolo de depuração do Chromium (Network) para **ler** o WebSocket do jogo:
  detecta queda, conexão perdida e jogo travado (sem mensagens da simulação; `pong`/chat não contam, mesma regra do cliente do jogo)
  e recarrega com espera crescente (15 s → 5 min). Antes do primeiro login bem-sucedido não recarrega nada.
- O protocolo do jogo é JSON com campo `t` (ex.: `estado`, `market`, `pvp`, `mercado.favPreco`). Leitores ficam em `src/main/leitor.ts`.
- **Leitura automática** (`src/main/amostras.ts`): o Vigia guarda sozinho 1 exemplo de cada tipo de mensagem do jogo em `%APPDATA%\Vigia\leitura\mensagens` (token, senha, e-mail etc. apagados antes de salvar) e o código do cliente em `leitura\cliente` (avisa quando o jogo atualiza). É a base para os próximos leitores.
- **Diário e logs ao vivo** (`src/main/diario.ts`): grava eventos, avisos e erros (`console.warn`/`console.error`) em `%APPDATA%\Vigia\vigia-log.txt` e exibe em tempo real pela janela de logs (`Ctrl + Shift + L`).
- Meta PvP: JSON públicos do projeto comunitário [Pokepocket Ferramentas](https://iampiscis.github.io/pokepocketferramentas/), em cache por 3 h.
- Tabuleiro (`src/shared/tabuleiro.ts`): 30 casas em 5 fileiras (6, 8, 8, 4, 4), até 5 Pokémon. Alcance = f(SpAtk − max(Atk, HP)).
  A sugestão de posição verifica primeiro se existe algum jogador do Top usando a **mesma composição fechada** (aplicando as casas exatas do jogador de maior peso entre eles). Caso não exista (ou no modo *Ponderado global*), aloca cada espécie na casa exata mais usada no Top com peso contínuo baseado na qualidade do jogador (posição no ranking, pontos e taxa de vitória suavizada), caindo para a distribuição de fileira por alcance quando há poucas amostras.

## Modo de teste (desenvolvimento)

`VIGIA_DADOS=<pasta>` usa outra pasta de dados; `VIGIA_CAPTURA=<pasta>` abre as abas em `VIGIA_ABAS` (ex.: `Contas,PvP:Times`) e salva prints e `status.json` das lives; `esperarN` espera N segundos;
`VIGIA_SIMULAR_MERCADO=1` injeta um aviso de mercado falso; `VIGIA_SIMULAR_OFICIAIS=<arquivo>` injeta uma mensagem com a lista de oficiais; o passo `link=<url>` em `VIGIA_ABAS` simula o clique num link de dentro do jogo.
