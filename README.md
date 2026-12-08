# Vigia

App desktop (Windows) para rodar até 4 contas do [pokeidle.io](https://pokeidle.io) ao mesmo tempo, com monitoramento,
alertas, lives para pontos de canal e ferramentas de PvP. **Só observa e sugere:** nunca envia comandos ao jogo.

## Rodar

- Dois cliques em `Iniciar Vigia.cmd`, ou
- `npm run dev` (desenvolvimento, com recarga automática da interface)

## O que tem

| Aba | O que faz |
| --- | --- |
| Contas | Até 4 contas, cada uma com login/cookies/cache próprios. Grade ou principal + miniaturas. Abas não dormem (minimizado ou na bandeja). **Modo desempenho:** o jogo roda mas não é desenhado; mostra um print a cada N s (clique para ver ao vivo). |
| Lives | Twitch/Kick mudas, 160p na Twitch, só o vídeo no quadro. Um login por plataforma (botão "Entrar na Twitch/Kick") vale para todas. Dá play sozinho, passa pelo aviso de conteúdo, resgata o baú de bônus, recarrega se travar. Feito para 12+ ao mesmo tempo. **Canal fora do ar não abre página** (custo zero): o verificador (`src/main/verificador.ts`) checa a cada N min (Twitch: página pública do canal; Kick: player público escondido por ~3 s) e só abre o player quando o canal entra; fecha quando a live acaba. "Importar do IdleDeck" traz os canais de lá (abas, canais fixos, histórico das lives; nunca os arquivos de contas). Mostra os **streamers oficiais do jogo** (lista que o servidor manda, com quem está ao vivo); clicar num streamer nas listas "Twitch/Kick ao vivo" de dentro do jogo abre a live aqui. Modo **Seguir os oficiais ao vivo**: abre/fecha sozinho até N por plataforma. |
| PvP | Tier list, times e posições dos top players, mapa de calor por espécie e montador de time com posições sugeridas. |
| Mercado | Repassa os avisos de preço de favoritos que o servidor do jogo envia (`mercado.favPreco`) para Windows/Discord/Telegram. |
| Painel | Estado de cada conta, horas online, quedas, recuperações automáticas, memória/CPU e log de eventos. |
| Ajustes | Contas, desempenho, lives, alertas (Windows, som, Discord, Telegram), recarga automática, textos vigiados. |

## Como funciona por dentro

- **Electron + React + TypeScript** (`electron-vite`).
- Cada conta é um `<webview>` com partição persistente (`persist:conta-<id>`). Lives usam `persist:live-twitch` / `persist:live-kick`.
- Camadas fora da tela (outra aba, minimizado, bandeja) ficam com `visibility:hidden`: não desenham, mas timers e conexões seguem (medido: CPU 2,3% → 0,2% por conta).
- O monitor (`src/main/monitor.ts`) usa o protocolo de depuração do Chromium (Network) para **ler** o WebSocket do jogo:
  detecta queda, conexão perdida e jogo travado (sem mensagens da simulação; `pong`/chat não contam, mesma regra do cliente do jogo)
  e recarrega com espera crescente (15 s → 5 min). Antes do primeiro login bem-sucedido não recarrega nada.
- O protocolo do jogo é JSON com campo `t` (ex.: `estado`, `market`, `pvp`, `mercado.favPreco`). Leitores ficam em `src/main/leitor.ts`.
- **Leitura automática** (`src/main/amostras.ts`): o Vigia guarda sozinho 1 exemplo de cada tipo de mensagem do jogo em `%APPDATA%\Vigia\leitura\mensagens` (token, senha, e-mail etc. apagados antes de salvar) e o código do cliente em `leitura\cliente` (avisa quando o jogo atualiza). É a base para os próximos leitores.
- Meta PvP: JSON públicos do projeto comunitário [Pokepocket Ferramentas](https://iampiscis.github.io/pokepocketferramentas/), em cache por 3 h.
- Tabuleiro (`src/shared/tabuleiro.ts`): 30 casas em 5 fileiras (6, 8, 8, 4, 4), até 5 Pokémon. Alcance = f(SpAtk − max(Atk, HP)).
  A sugestão de posição usa a distribuição real de fileiras dos times do top por alcance e por espécie. Na validação deixa-um-de-fora com 131 times do top,
  a fileira bate em ~54% e fica entre as 2 mais prováveis em ~76% (os próprios top players variam bastante).

## Modo de teste (desenvolvimento)

`VIGIA_DADOS=<pasta>` usa outra pasta de dados; `VIGIA_CAPTURA=<pasta>` abre as abas em `VIGIA_ABAS` (ex.: `Contas,PvP:Times`) e salva prints e `status.json` das lives; `esperarN` espera N segundos;
`VIGIA_SIMULAR_MERCADO=1` injeta um aviso de mercado falso; `VIGIA_SIMULAR_OFICIAIS=<arquivo>` injeta uma mensagem com a lista de oficiais; o passo `link=<url>` em `VIGIA_ABAS` simula o clique num link de dentro do jogo.
