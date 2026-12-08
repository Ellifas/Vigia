// Tipos compartilhados entre o processo principal (main) e a interface (renderer).

export const GAME_URL = 'https://pokeidle.io/app'
export const MAX_CONTAS = 4

export interface Conta {
  id: string
  nome: string
  url: string
  ativa: boolean
}

export type Plataforma = 'twitch' | 'kick'

export interface Live {
  id: string
  plataforma: Plataforma
  canal: string
  ativa: boolean
  auto?: boolean // colocada pelo modo "seguir oficiais"; sai sozinha quando a live acaba
}

export interface Config {
  contas: Conta[]
  lives: Live[]
  alertas: {
    windows: boolean
    som: boolean
    discordWebhook: string
    telegramToken: string
    telegramChatId: string
  }
  monitor: {
    recarregarSozinho: boolean
    minutosSemDadosParaTravado: number
    textosVigiados: string[]
    abrirComWindows: boolean // abre o Vigia sozinho quando o Windows liga (depois de tela azul, atualização, queda de luz)
    avisarAoMinimizarBandeja: boolean // mostra popup ao clicar no X explicando que continua rodando na bandeja
  }
  mercado: {
    alertarQuedas: boolean
    alertarAltas: boolean
    quedaMinimaPct: number // só alerta quedas de pelo menos X% (0 = qualquer queda)
  }
  desempenho: {
    ativo: boolean // mostra prints em vez do jogo ao vivo (o jogo continua rodando, só não é desenhado)
    segundosEntrePrints: number
  }
  livesOpcoes: {
    paginaLeve: boolean // só o player (sem chat/menus): ~40% menos RAM; confirmar se pontua
    resgatarBau: boolean // clica no baú de bônus de pontos do canal da Twitch
    aceitarAvisoConteudo: boolean // passa pelo aviso de conteúdo adulto/sensível da Twitch
    recarregarHoras: number
    seguirOficiais: boolean // mantém abertas, sozinho, as lives oficiais do jogo que estão ao vivo
    maxPorPlataforma: number // até quantas lives por plataforma (o IdleDeck usava 6 + 6)
    minutosEntreChecagens: number // canal fora do ar: de quanto em quanto tempo ver se entrou (sem abrir página)
    avisarAoVivo: boolean // notifica quando um canal seu entra no ar
    maxTocandoTwitch: number // rodízio: quantas lives da Twitch tocam ao mesmo tempo (as outras no ar esperam na fila)
    maxTocandoKick: number
    rodizioMinutos: number // com fila: a cada quantos min a que toca há mais tempo cede a vez (0 = não rodar)
  }
  modoJogo: {
    ativo: boolean // com um desses jogos aberto: pausa as lives, contas em print e o Vigia em prioridade baixa
    jogos: string // nomes dos executáveis, separados por vírgula (ex.: cs2.exe)
  }
}

export const CONFIG_PADRAO: Config = {
  contas: [],
  lives: [],
  alertas: { windows: true, som: true, discordWebhook: '', telegramToken: '', telegramChatId: '' },
  monitor: {
    recarregarSozinho: true,
    minutosSemDadosParaTravado: 3,
    textosVigiados: ['verification', 'verificação', 'captcha'],
    abrirComWindows: true,
    avisarAoMinimizarBandeja: true,
  },
  mercado: { alertarQuedas: true, alertarAltas: false, quedaMinimaPct: 0 },
  desempenho: { ativo: true, segundosEntrePrints: 20 },
  livesOpcoes: { paginaLeve: false, resgatarBau: true, aceitarAvisoConteudo: true, recarregarHoras: 6, seguirOficiais: false, maxPorPlataforma: 6, minutosEntreChecagens: 3, avisarAoVivo: false, maxTocandoTwitch: 6, maxTocandoKick: 6, rodizioMinutos: 30 },
  modoJogo: {
    ativo: true,
    jogos: 'cs2.exe, VALORANT-Win64-Shipping.exe, r5apex.exe, r5apex_dx12.exe, FortniteClient-Win64-Shipping.exe, League of Legends.exe, RainbowSix.exe, cod.exe, dota2.exe, overwatch.exe',
  },
}

export type EstadoConta = 'parada' | 'carregando' | 'ok' | 'sem-conexao' | 'travada' | 'caiu' | 'offline'

export interface StatusConta {
  id: string
  estado: EstadoConta
  motivo?: string
  proximaTentativaEm?: number
  online?: boolean
  wsAbertos: number
  ultimoFrameEm?: number
  framesRecebidos: number
  bytesRecebidos: number
  memoriaMB?: number
  cpu?: number
}

export type EstadoLive = 'carregando' | 'tocando' | 'pausada' | 'offline' | 'precisa-login' | 'erro'

// Fase do canal: fora do ar = nenhuma página aberta (custo zero), só checagens leves de tempos em tempos.
export type FaseLive = 'verificando' | 'no-ar' | 'fora-do-ar'

export interface StatusLive {
  id: string
  estado: EstadoLive
  fase?: FaseLive
  checando?: boolean
  checadaEm?: number
  proximaChecagemEm?: number
  titulo?: string
  aoVivoDesde?: number
  espectadores?: string
  avatar?: string
  vistoAoVivoEm?: number // última vez que o Vigia viu esse canal no ar
  assistidoHojeS?: number // segundos tocando hoje
  saldoPontos?: number // saldo de pontos do canal (lido pelo auditor na página completa, escondida)
  saldoEm?: number
  ganhoPorHora?: number // pontos/hora nas últimas ~3 h
  naFila?: boolean // no ar, mas esperando vaga no rodízio (sem player aberto)
  tocandoDesde?: number
  semPontos?: boolean // tocou 45+ min sem ganhar ponto nenhum
  url?: string // onde a página da live está de fato (diagnóstico: raid/redirecionamento)
  diag?: Record<string, unknown>
  qualidade?: number // altura do vídeo (ex.: 160)
  pontos?: string // saldo de pontos do canal, quando a página mostra
  bausResgatados: number
  logado?: boolean
  memoriaMB?: number
  cpu?: number
}

export interface StatusGeral {
  contas: Record<string, StatusConta>
  lives: Record<string, StatusLive>
  memoriaTotalMB: number
  cpuTotal: number
  tiposDeMensagem: number
  oficiais: Oficiais
  modoJogo?: string | null // jogo aberto que ligou o modo jogo (ex.: cs2.exe)
}

// Streamers oficiais do jogo: o servidor manda a lista (com quem está ao vivo) quando a conta conecta.
export interface Oficial {
  canal: string // login na Twitch / slug na Kick
  nome: string
  aoVivo: boolean
  espectadores: number
}
export interface Oficiais {
  twitch: Oficial[]
  kick: Oficial[]
  em: number // quando o servidor mandou (0 = ainda não chegou)
}

export interface EstatisticaDia {
  data: string // AAAA-MM-DD
  segundosOnline: number
  quedas: number
  recuperadasSozinho: number
}

export interface Evento {
  em: number
  contaId?: string
  nivel: 'info' | 'aviso' | 'erro'
  texto: string
}

// Aviso de preço de favorito do mercado (mensagem "mercado.favPreco" que o servidor envia sozinho).
export interface AvisoMercado {
  em: number
  contaId: string
  nome: string
  speciesId?: number
  looktype?: number
  shiny: boolean
  nivel?: number
  preco: number
  moeda?: string // 'orb' = gemas; outro/ausente = ouro
  precoAntes: number
  moedaAntes?: string
  direcao: 'caiu' | 'subiu' | 'mudou'
  pct?: number
  enquantoFora: boolean
}

// ---- Pokémons das contas e estado de PvP (observados passivamente) ----

export interface MeuPokemon {
  conta: string
  id?: number
  nome: string
  speciesId?: number
  looktype?: number
  shiny: boolean
  level?: number
  nota?: number
  quality?: number
  potencia?: number
  ivTotal?: number
  ivs?: Record<string, number>
  refinoTotal?: number
  tmElemental?: string | null
  tmAoe?: boolean
  poder?: number
}

export interface EstadoPvpConta {
  time?: unknown[]
  casas?: unknown
  formacoes?: unknown
  rank?: unknown
  posicao?: number
  atualizadoEm?: number
}

export interface DadosPvpContas {
  estado: Record<string, EstadoPvpConta>
  pokemons: MeuPokemon[]
}

// ---- Dados de meta PvP (fonte pública: pokepocketferramentas) ----

export interface MetaPk {
  speciesId: number
  nome: string
  looktype: number
  shiny?: boolean
  casa?: number
  alcance?: number
  ordem?: number
}

export interface MetaJogador {
  nick: string
  pos: number
  pontos: number
  vitorias: number
  derrotas: number
  guild?: { tag: string; cor: string; nome: string }
  pks: MetaPk[]
}

export interface TierItem {
  speciesId: number
  nome: string
  looktype: number
  tipos: string[]
  score: number
  uso: number
  vitorias: number
  usoTopo: number
  nota: number
}

export interface MetaDados {
  carregadoEm: number
  tier?: {
    geradoEm: string
    versaoJogo: string
    janelas: Record<string, { de: string; ate: string; partidas: number; tiers: { tier: string; itens: TierItem[] }[] }>
  }
  posicionamento?: {
    geradoEm: string
    jogadores: MetaJogador[]
    outros: MetaJogador[]
  }
  erro?: string
}

// Agente de compras (chat com o Claude).
export interface MensagemAgente {
  papel: 'usuario' | 'agente'
  texto: string
}
export type EventoAgente =
  | { tipo: 'texto'; texto: string } // pedaço da resposta (streaming)
  | { tipo: 'ferramenta'; texto: string } // "Consultando preços de X"
  | { tipo: 'nova-volta' } // depois das consultas, o agente volta a escrever
  | { tipo: 'fim' }
  | { tipo: 'erro'; texto: string }

export interface ApiVigia {
  agentePerguntar(texto: string): Promise<void>
  agenteParar(): Promise<void>
  agenteLimpar(): Promise<void>
  agenteConversa(): Promise<MensagemAgente[]>
  agentePronto(): Promise<boolean> // o Claude Code está instalado neste PC
  aoAgente(cb: (e: EventoAgente) => void): () => void
  obterConfig(): Promise<Config>
  salvarConfig(c: Config): Promise<Config>
  registrarWebview(tipo: 'conta' | 'live', id: string, webContentsId: number): Promise<void>
  recarregarConta(id: string): Promise<void>
  recarregarLive(id: string): Promise<void>
  capturarConta(id: string): Promise<string | null> // print JPEG (data URL) da aba da conta
  abrirLoginLive(p: Plataforma): Promise<void>
  abrirPastaDados(): Promise<void>
  obterEstatisticas(): Promise<Record<string, EstatisticaDia[]>>
  obterEventos(): Promise<Evento[]>
  obterMeta(forcar?: boolean): Promise<MetaDados>
  obterPvpContas(): Promise<DadosPvpContas>
  testarAlerta(): Promise<string>
  obterAvisosMercado(): Promise<AvisoMercado[]>
  aoAvisoMercado(cb: (a: AvisoMercado[]) => void): () => void
  aoStatus(cb: (s: StatusGeral) => void): () => void
  aoEvento(cb: (e: Evento) => void): () => void
  aoJanelaVisivel(cb: (visivel: boolean) => void): () => void
  aoJanelaFocada(cb: (focada: boolean) => void): () => void
  aoConfig(cb: (c: Config) => void): () => void // o main mudou a config (ex.: live aberta pelo jogo)
  aoAbrirLive(cb: (id: string) => void): () => void
  checarLiveAgora(id: string): Promise<void>
  abrirChatDaLive(id: string): Promise<void> // página completa do canal (chat, pontos) numa janela
  importarDoIdleDeck(): Promise<{ plataforma: Plataforma; canal: string }[]> // clicou num streamer dentro do jogo
}
