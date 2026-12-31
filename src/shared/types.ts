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
  reset: {
    horarios: string[] // "HH:MM": nesses horários recarrega as páginas (devolve a memória acumulada)
    contas: boolean // o reset dos horários inclui as contas do jogo
    lives: boolean // ...e as lives
    limiteMBConta: number // conta passou disso: recarrega só ela (0 = desligado)
    limiteMBLive: number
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
  livesOpcoes: {
    paginaLeve: false,
    resgatarBau: true,
    aceitarAvisoConteudo: true,
    recarregarHoras: 6,
    seguirOficiais: false,
    maxPorPlataforma: 6,
    minutosEntreChecagens: 3,
    avisarAoVivo: false,
    maxTocandoTwitch: 6,
    maxTocandoKick: 6,
    rodizioMinutos: 30,
  },
  modoJogo: {
    ativo: true,
    jogos: 'cs2.exe, VALORANT-Win64-Shipping.exe, r5apex.exe, r5apex_dx12.exe, FortniteClient-Win64-Shipping.exe, League of Legends.exe, RainbowSix.exe, cod.exe, dota2.exe, overwatch.exe',
  },
  reset: { horarios: ['05:00', '17:00'], contas: true, lives: true, limiteMBConta: 900, limiteMBLive: 700 },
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
  voto?: EstadoVoto
}

// Vote & Ganhe (IdleHub.io), lido da resposta que o próprio jogo pede ao entrar (/idlehub/me).
export interface EstadoVoto {
  ativo: boolean
  disponivelEm: number // quando o próximo voto passa a valer (<= agora: já dá para votar)
  votos?: number
  faltamParaDiamante?: number
  votosPorDiamante?: number
  lidoEm: number
  abertoEm?: number // quando você clicou em Votar no Vigia (o jogo só confirma no próximo recarregamento)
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

export interface LoginLive {
  logado: boolean
  usuario?: string
}

export interface StatusGeral {
  contas: Record<string, StatusConta>
  lives: Record<string, StatusLive>
  loginsLives: Record<Plataforma, LoginLive>
  memoriaTotalMB: number
  cpuTotal: number
  tiposDeMensagem: number
  oficiais: Oficiais
  modoJogo?: string | null // jogo aberto que ligou o modo jogo (ex.: cs2.exe)
  reset?: EstadoReset
  atualizacao?: EstadoAtualizacao
}

export interface EstadoReset {
  naFila: number // páginas esperando a vez de recarregar
  proximo?: string // "hoje às 17:00"
  ultimo?: { em: number; motivo: string; paginas: number }
}

// Versão instalada e atualização automática (só no Vigia instalado pelo .exe).
export interface EstadoAtualizacao {
  versao: string
  fase: 'codigo' | 'desligado' | 'procurando' | 'em-dia' | 'baixando' | 'pronta' | 'erro'
  nova?: string
  progresso?: number // % do download
  erro?: string
  checadoEm?: number
  instalaEm?: number // quando reinicia sozinho para instalar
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

// ---- Mercado observado localmente ----

export type MoedaMercado = 'orb' | 'gold'

export interface AlvoAvaliacao {
  speciesId?: number
  nome?: string
  shiny: boolean
  level?: number
  nota?: number
  quality?: number
  potencia?: number
  ivTotal?: number
  refinoTotal?: number
  tmAoe?: boolean
}

export interface ComparavelMercado {
  origem: 'venda' | 'anuncio'
  preco: number
  moeda: MoedaMercado
  nivel?: number
  nota?: number
  quality?: number
  potencia?: number
  ivTotal?: number
  refinoTotal?: number
  tmElemental?: string | null
  tmAoe?: boolean
  quando?: number
  similaridade: number // 0..100
}

export interface ResumoMoeda {
  moeda: MoedaMercado
  vendasN: number
  anunciosN: number
  mediaVendas?: number
  medianaVendas?: number
  minVenda?: number
  maxVenda?: number
  mediaAnuncios?: number
  minAnuncio?: number
  sugeridoRapido?: number // percentil 25 ponderado por similaridade
  sugeridoJusto?: number // mediana ponderada (P50)
  sugeridoEsperar?: number // percentil 75 ponderado
  liquidoRapido?: number
  liquidoJusto?: number
  liquidoEsperar?: number
  baseUsada: 'vendas' | 'misto' | 'nenhuma'
  confianca: 'alta' | 'media' | 'baixa' | 'sem-dados'
  comparaveis: ComparavelMercado[]
}

export interface AvaliacaoMercado {
  orb: ResumoMoeda
  gold: ResumoMoeda
  totalObservado: number
}

export interface EspecieObservada {
  nome: string
  speciesId?: number
  vendas: number
  anuncios: number
}

export interface PedidoHistoricoMercado {
  speciesId?: number
  nome?: string
  shiny?: boolean
  forcar?: boolean
}

export interface ResultadoBuscaHistorico {
  ok: boolean
  status: 'enviado' | 'cache' | 'sem-conta' | 'sem-ws'
  mensagem: string
  conta?: string
}

// ---- Motor oficial da Calculadora (pokepocketferramentas) ----

export interface StatsSeis {
  hp: number
  atk: number
  def: number
  spAtk: number
  spDef: number
  speed: number
}

export interface CalcStatusMotor {
  pronto: boolean
  versaoJogo: string | null
  atualizadoEm: string | null
  especies: number
  erro?: string
}

export interface CalcEspecieResumo {
  speciesId: number
  nome: string
  tipos: string[]
  looktype: number | null
  lookShiny: number | null
  mega: boolean
}

export interface CalcEntradaPk {
  speciesId: number
  level: number
  potencia: number
  quality: number
  shiny: boolean
  ivs: StatsSeis
  refino?: Partial<StatsSeis>
  tmElemental?: string | null
  tmFisico?: boolean
  tmAoe?: boolean
  nota?: number | null
  origem?: number | null
}

export interface CalcGolpeResumo {
  nome: string | null
  power: number | null
  tipo: string | null
  categoria: string | null
  cdMs: number | null
  zmove: boolean
}

export interface CalcFormaSimulada extends CalcEspecieResumo {
  stats: StatsSeis
  statsPvp: StatsSeis
  pvp: number
  pve: number
  nota: number | null
  poder: number
  alcance: number
  golpe: CalcGolpeResumo | null
}

export interface CalcSimulacao {
  speciesId: number
  nome: string
  tipos: string[]
  looktype: number | null
  lookShiny: number | null
  mega: boolean
  lendario: boolean
  base: StatsSeis
  stats: StatsSeis
  statsPvp: StatsSeis
  nivelPvp: number
  pvp: number
  pve: number
  nota: number | null
  poder: number
  alcance: number
  golpe: CalcGolpeResumo | null
  score: {
    pvp: number | null
    pve: number | null
    formaPvp: string | null
    formaPve: string | null
    ataque: number | null
    resistencia: number | null
    pveNv100: number | null
  }
  formas: CalcFormaSimulada[]
  erro?: string
}

export interface CalcFaixaPreco {
  rapido: number
  justo: number
  esperar: number
  confianca: number | null
}

export interface CalcPrecoModelo {
  gemas: CalcFaixaPreco | null
  coins: CalcFaixaPreco | null
  confianca: number | null
  vendas: number
  cambio: number | null
  atualizadoEm?: string | null
  versaoModelo?: string | null
  briao?: boolean
  erro?: string
}

export interface CalcFichaLida {
  speciesId: number | null
  nome: string | null
  level: number | null
  potencia: number | null
  quality: number | null
  nota: number | null
  shiny: boolean
  ivs: Partial<StatsSeis>
  refino: StatsSeis
  tmElemental: string | null
  tmFisico: boolean
  tmAoe: boolean
}

export interface CalcPedidoComparacao {
  a: CalcEntradaPk
  b: CalcEntradaPk
  nivel: number
  aplicarMega: boolean
  formaIdA?: number | null
  formaIdB?: number | null
}

export interface CalcResultadoComparacao {
  nivel: number
  nivelPvp: number
  a: CalcSimulacao
  b: CalcSimulacao
  formasA: CalcEspecieResumo[]
  formasB: CalcEspecieResumo[]
  duelo: {
    pctA: number
    pctB: number
    poderA: number
    poderB: number
    favorito: 'a' | 'b'
    empate: boolean
    efA?: number
    efB?: number
    golpeA?: string | null
    golpeB?: string | null
  } | null
  erro?: string
}

// ---- Motor de Melhor Hunt (pokepocketferramentas + estado das contas) ----

export type HuntObjetivo = 'xp' | 'xpTreinador' | 'coins' | 'kph' | 'cap' | 'shiny' | 'ovo'

export interface EstadoContaHunt {
  conta: string
  nivelTreinador?: number
  pokemonAtivoId?: number
  huntAtual?: string
  vip?: boolean
  bike?: string
  xpBoost?: boolean
  xpBoostPokemon?: boolean
  lootBoost?: boolean
  captureBoost?: boolean
  shinyLure?: boolean
  sacrificio?: boolean
  boostGuild?: boolean
  guildPos?: number
  twitch?: boolean
  kick?: boolean
  atrasadosAlvo?: number
  atualizadoEm: number
}

export interface HuntBolaInfo {
  id: number
  chave: string
  nome: string
  catchRate: number
  priceGold: number | null
}

export interface HuntBikeInfo {
  id: string
  rotulo: string
  vel: number
}

export interface HuntServidorEstado {
  diaTipo?: string | null
  diaFim?: number | null
  eventoTitulo?: string | null
  xpTreinadorPct: number
  xpPokemonPct: number
  farmPct: number
}

export interface HuntStatusMotor {
  pronto: boolean
  versaoJogo: string | null
  versaoHunts: string | null
  totalHunts: number
  servidor: HuntServidorEstado | null
  bolas: HuntBolaInfo[]
  bikes: HuntBikeInfo[]
  regioes: string[]
  erro?: string
}

export interface HuntOpcoes {
  treinador?: number | null
  bike: string
  vip: boolean
  pocao: boolean
  xpBoost: boolean
  xpBoostPokemon: boolean
  lootBoost: boolean
  sacrificio: boolean
  boostGuild: boolean
  guildPos: number
  twitch: boolean
  kick: boolean
  bolaId: number | null
  captureBoost: boolean
  shinyLure: boolean
  liveCaptura: boolean
  atrasados: boolean
  atrasadosAlvo?: number | null
  podio: number
  tipoDoDia: string // 'auto' | '' | 'DRAGON' etc.
  escudo: boolean
  usarEventoServidor: boolean
  objetivo: HuntObjetivo
  soLiberadas: boolean
  semMortes: boolean
  regiao: string
  busca?: string
  minhaHunt?: string
  limite?: number
}

export interface HuntPedidoAnalise {
  pk: CalcEntradaPk
  op: HuntOpcoes
}

export interface HuntEspecieItem {
  id: number
  nome: string
  tipos: string[]
  looktype: number | null
  w: number
}

export interface HuntLinha {
  slug: string
  nome: string
  nivel: number
  regiao: string | null
  especies: HuntEspecieItem[]
  liberada: boolean
  origem: string
  horasMedidas: number | null
  melhorGolpe: { nome: string; tipo: string; zmove: boolean } | null
  efetividade: number
  inviavel: boolean
  motivo?: string
  aoe: boolean
  ttk: number
  morto: number
  porAbate: number
  kph: number
  kphFaixa: [number, number]
  mortesH: number
  umHit: boolean
  hitPct: number
  uptime: number
  xpPokemonH: number
  xpTreinadorH: number
  coinsH: number
  custoBolasH: number
  coinsLiqH: number
  capturaChance: number
  capturasH: number
  shinyH: number
  horasPorShiny: number | null
  fragOvoH: number
  fragBikeH: number
  pedrasH: { nome: string; h: number }[]
  horasProxMarco: number | null
  proxMarco: number | null
  notas: string[]
}

export interface HuntResultadoAnalise {
  obedece: boolean
  nivelMaxObediencia: number | null
  bonus: { pokemon: number; treinador: number; lootPct: number; itens: { nome: string; mult: number }[] }
  melhor: HuntLinha | null
  minhaHunt: HuntLinha | null
  totalFiltradas: number
  linhas: HuntLinha[]
  ms: number
  erro?: string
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
  votarConta(id: string): Promise<boolean>
  recarregarLive(id: string): Promise<void>
  capturarConta(id: string): Promise<string | null> // print JPEG (data URL) da aba da conta
  abrirLoginLive(p: Plataforma): Promise<void>
  abrirPastaDados(): Promise<void>
  obterEstatisticas(): Promise<Record<string, EstatisticaDia[]>>
  obterEventos(): Promise<Evento[]>
  obterMeta(forcar?: boolean): Promise<MetaDados>
  obterPvpContas(): Promise<DadosPvpContas>
  obterMeusPokemons(): Promise<MeuPokemon[]>
  obterEspeciesObservadas(): Promise<EspecieObservada[]>
  avaliarMercado(alvo: AlvoAvaliacao): Promise<AvaliacaoMercado>
  buscarHistoricoMercado(alvo: PedidoHistoricoMercado): Promise<ResultadoBuscaHistorico>
  aoMercadoAtualizado(cb: () => void): () => void
  calcCarregar(forcar?: boolean): Promise<CalcStatusMotor>
  calcEspecies(): Promise<CalcEspecieResumo[]>
  calcLerFicha(texto: string): Promise<CalcFichaLida | null>
  calcSimular(pk: CalcEntradaPk): Promise<CalcSimulacao>
  calcPreco(pk: CalcEntradaPk): Promise<CalcPrecoModelo>
  calcComparar(pedido: CalcPedidoComparacao): Promise<CalcResultadoComparacao>
  huntCarregar(forcar?: boolean): Promise<HuntStatusMotor>
  huntAnalisar(pedido: HuntPedidoAnalise): Promise<HuntResultadoAnalise>
  huntContas(): Promise<EstadoContaHunt[]>
  testarAlerta(): Promise<string>
  resetarAgora(): Promise<string>
  procurarAtualizacao(): Promise<void>
  instalarAtualizacao(): Promise<void>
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
  aoConfirmarFechar(cb: () => void): () => void
  responderFechar(acao: 'bandeja' | 'sair' | 'cancelar', naoMostrarMais: boolean): Promise<void>
}
