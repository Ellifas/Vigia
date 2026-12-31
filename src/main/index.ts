import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerMonitor, powerSaveBlocker, session, shell, Tray, webContents } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AlvoAvaliacao,
  CalcEntradaPk,
  CalcPedidoComparacao,
  Config,
  Evento,
  HuntPedidoAnalise,
  PedidoHistoricoMercado,
  Plataforma,
  StatusConta,
  StatusGeral,
  StatusLive,
} from '@shared/types'
import { amostrador, pastaLeitura } from './amostras'
import { alertar, limparAntiSpam } from './alertas'
import { avisosMercado, formatarPreco, lerMensagem, lerOficiais } from './leitor'
import { obterMeta } from './meta'
import { deveRepassar, medirProcessos, ultimaMedicao, linksDeLive, MonitorConta, MonitorLive, registrarHookWsConta, tratarPopup, type Ganchos } from './monitor'
import { paginaDoCanal, particaoDaLive } from '@shared/lives'
import { livesDoIdleDeck } from './idledeck'
import { Verificador } from './verificador'
import { AuditorPontos } from './pontos'
import { Rodizio } from './rodizio'
import {
  avaliarPrecoMercado,
  contasHuntObservadas,
  especiesObservadas,
  meusPokemons,
  observar,
  salvarObservatorio,
  solicitarHistoricoMercado,
} from './observatorio'
import { carregarMotorCalc, compararCalc, lerFichaCalc, listarEspeciesCalc, precoCalc, simularCalc } from './motorCalc'
import { analisarHunts, carregarMotorHunt } from './motorHunt'
import { claudeInstalado, conversaParaTela, limparConversa, pararAgente, perguntar, testarFerramentas } from './agente'
import { ajustarAutomaticas, atualizarOficiais, comLiveAberta, oficiais, registrarRemovidas } from './oficiais'
import { abrirJanelaLogs, anotar, aplicarInicioComWindows, bater, iniciarCapturaConsole, iniciarGuarda } from './diario'
import { atualizarLoginsLives, desconectarLive, loginViaNavegadorReal, obterLoginsLives } from './loginNavegador'
import { ModoJogo } from './modojogo'
import { gravarConsumo, somarConsumo } from './consumo'
import { Reset, type PaginaReset } from './reset'
import { estadoAtualizacao, iniciarAtualizador, instalarAgora, procurarAtualizacao } from './atualizador'
import { definirContas, estadoPvp, registrarPvp, reprocessarSeNecessario, semearDoCatalogo } from './pvp'
import { bloqueados, enxugarSessoesDasLives } from './enxuto'
import { abrirJanelaVoto } from './janelaVoto'
import { estatisticas, gravarJson, lerConfig, pastaDados, persistirEstatisticas, salvarConfig } from './store'

// Pasta de dados alternativa (testes): VIGIA_DADOS=<pasta>.
if (process.env.VIGIA_DADOS) app.setPath('userData', process.env.VIGIA_DADOS)

// Uma instância só: abrir de novo traz a janela existente para a frente.
if (!app.requestSingleInstanceLock()) app.quit()

// Erro não tratado no processo principal: anota no diário e segue sem travar contas/lives.
process.on('uncaughtException', (e) => anotar(`Erro não tratado: ${e?.stack ?? e}`))
process.on('unhandledRejection', (e: any) => anotar(`Promessa rejeitada sem tratamento: ${e?.stack ?? e}`))

// Mantém timers e animações rodando com a janela minimizada ou coberta.
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

let janela: BrowserWindow | null = null
let bandeja: Tray | null = null
let saindo = false
let confirmandoFechar = false
let cfg: Config = lerConfig()
definirContas(() => cfg.contas.map((c) => c.nome))
const contas = new Map<string, MonitorConta>()
const lives = new Map<string, MonitorLive>()
const eventos: Evento[] = []

const enviar = (canal: string, dados: unknown) => {
  if (janela && !janela.isDestroyed()) janela.webContents.send(canal, dados)
}

const ganchos: Ganchos = {
  cfg: () => cfg,
  evento: (e) => {
    const ev = { em: Date.now(), ...e }
    eventos.push(ev)
    anotar(`${e.nivel === 'info' ? '' : e.nivel.toUpperCase() + ' '}${e.contaId ? (cfg.contas.find((c) => c.id === e.contaId)?.nome ?? e.contaId) + ': ' : ''}${e.texto}`)
    if (eventos.length > 500) eventos.splice(0, eventos.length - 500)
    enviar('evento', ev)
  },
  alerta: (titulo, texto, chave) => {
    void alertar(cfg, { titulo, texto, chave }, () => enviar('tocar-som', null))
  },
  mensagem: (conta, msg) => {
    const entrouMercado = observar(conta.nome, msg)
    if (entrouMercado) enviar('mercado-atualizado', null)
    registrarPvp(conta.nome, msg)
    const ofs = lerOficiais(msg)
    if (ofs) {
      atualizarOficiais(ofs)
      for (const l of cfg.lives) if (ofs[l.plataforma]?.some((o) => o.canal === l.canal && o.aoVivo)) verificador.checarAgora(l.id)
      ajustarLives()
    }
    const r = lerMensagem(conta.id, msg)
    if (!r) return
    enviar('aviso-mercado', r.avisos)
    for (const a of r.avisos) {
      const queda = a.direcao === 'caiu' && cfg.mercado.alertarQuedas && Math.abs(a.pct ?? 100) >= cfg.mercado.quedaMinimaPct
      const alta = a.direcao !== 'caiu' && cfg.mercado.alertarAltas
      if (!queda && !alta) continue
      const seta = a.direcao === 'caiu' ? '▼' : a.direcao === 'subiu' ? '▲' : '⇄'
      const pct = a.pct != null ? ` (${a.pct > 0 ? '+' : ''}${a.pct}%)` : ''
      const nivel = a.nivel ? ` · nível ${a.nivel}` : ''
      const fora = a.enquantoFora ? ' (enquanto você estava fora)' : ''
      ganchos.alerta(
        `${seta} Mercado: ${a.nome}${a.shiny ? ' ✨' : ''}${pct}`,
        `${formatarPreco(a.precoAntes, a.moedaAntes)} → ${formatarPreco(a.preco, a.moeda)}${nivel}${fora} — visto por ${conta.nome}`,
        `mercado-${a.nome}-${a.preco}-${a.moeda}`,
      )
    }
  },
}

const verificador = new Verificador(
  (l, c) => {
    const nome = `${l.canal} (${l.plataforma === 'twitch' ? 'Twitch' : 'Kick'})`
    ganchos.evento({ nivel: 'info', texto: `${nome} entrou ao vivo${c.titulo ? `: ${c.titulo}` : ''}` })
    if (cfg.livesOpcoes.avisarAoVivo) ganchos.alerta(`🔴 ${nome} está ao vivo`, c.titulo ?? 'O Vigia já abriu a live para pontuar.', `ao-vivo-${l.id}`)
  },
  (l) => ganchos.evento({ nivel: 'info', texto: `${l.canal} (${l.plataforma === 'twitch' ? 'Twitch' : 'Kick'}) saiu do ar; voltou a só checar` }),
)

const auditor = new AuditorPontos()
const rodizio = new Rodizio()
const modoJogo = new ModoJogo(
  () => cfg.modoJogo,
  (jogo) => {
    const texto = jogo ? `Modo jogo ligado (${jogo} aberto): lives pausadas, Vigia em prioridade baixa. As contas seguem farmando.` : 'Modo jogo desligado (o jogo fechou): lives e prioridade voltaram ao normal.'
    ganchos.evento({ nivel: 'info', texto })
  },
)

// Reset das páginas (horários, botão e limite de memória por página).
const reset = new Reset({
  cfg: () => cfg.reset,
  paginas: () => {
    const lista: PaginaReset[] = []
    for (const [id, m] of contas) {
      if (!m.wc || m.wc.isDestroyed()) continue
      const nome = cfg.contas.find((c) => c.id === id)?.nome ?? id
      lista.push({ chave: `conta:${id}`, tipo: 'conta', nome, memoriaMB: () => m.status().memoriaMB, recarregar: () => m.recarregar(false) })
    }
    for (const l of lives.values()) {
      if (!l.wc || l.wc.isDestroyed()) continue
      lista.push({ chave: `live:${l.live.id}`, tipo: 'live', nome: `${l.live.canal} (${l.live.plataforma === 'twitch' ? 'Twitch' : 'Kick'})`, memoriaMB: () => l.status().memoriaMB, recarregar: () => l.recarregar() })
    }
    return lista
  },
  anotar: (t) => anotar(t),
  mudou: () => emitirStatus(),
})

function aplicarConfig(novo: Config) {
  cfg = novo
  salvarConfig(cfg)
  sincronizarMonitores()
  enviar('config', cfg)
}

function ajustarLives() {
  const lista = ajustarAutomaticas(cfg, (id) => lives.get(id)?.status().estado)
  if (!lista) return
  const antes = new Set(cfg.lives.map((l) => l.id))
  const entraram = lista.filter((l) => !antes.has(l.id)).map((l) => l.canal)
  const sairam = cfg.lives.filter((l) => !lista.some((x) => x.id === l.id)).map((l) => l.canal)
  aplicarConfig({ ...cfg, lives: lista })
  if (entraram.length || sairam.length)
    ganchos.evento({
      nivel: 'info',
      texto: [entraram.length && `Lives oficiais abertas: ${entraram.join(', ')}`, sairam.length && `encerradas: ${sairam.join(', ')}`].filter(Boolean).join(' · '),
    })
}

linksDeLive.abrir = (p, canal) => {
  const r = comLiveAberta(cfg, p, canal)
  aplicarConfig({ ...cfg, lives: r.lives })
  ajustarLives()
  if (janela) {
    if (janela.isMinimized()) janela.restore()
    janela.show()
    janela.focus()
  }
  enviar('abrir-live', r.id)
  if (r.nova) ganchos.evento({ nivel: 'info', texto: `Live aberta pelo jogo: ${canal} (${p === 'twitch' ? 'Twitch' : 'Kick'})` })
}

function sincronizarMonitores() {
  for (const c of cfg.contas) {
    if (c.ativa) registrarHookWsConta(c.id)
    const m = contas.get(c.id)
    if (m) m.atualizarConta(c)
    else contas.set(c.id, new MonitorConta(c, ganchos))
  }
  for (const [id, m] of contas) {
    if (!cfg.contas.some((c) => c.id === id && c.ativa)) {
      m.desanexar()
      if (!cfg.contas.some((c) => c.id === id)) contas.delete(id)
    }
  }
  for (const l of cfg.lives) {
    const m = lives.get(l.id)
    if (m) m.live = l
    else lives.set(l.id, new MonitorLive(l, ganchos))
  }
  for (const id of lives.keys()) if (!cfg.lives.some((l) => l.id === id)) lives.delete(id)
}

function criarJanela() {
  janela = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 640,
    minHeight: 480,
    title: 'Vigia',
    icon: join(app.getAppPath(), 'build/icon.png'),
    show: false,
    backgroundColor: '#1b1b1e',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      webviewTag: true,
      backgroundThrottling: false,
    },
  })

  if (process.env.VIGIA_CAPTURA) janela.setPosition(-6000, 0)
  janela.once('ready-to-show', () => (process.env.VIGIA_CAPTURA ? janela?.showInactive() : janela?.show()))

  janela.webContents.on('will-attach-webview', (_e, prefs, params) => {
    delete (prefs as any).preload
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
    prefs.backgroundThrottling = false
    prefs.autoplayPolicy = 'no-user-gesture-required'
    if (!/^persist:(conta|live)-/.test(params.partition ?? '')) params.partition = 'persist:conta-invalida'
  })
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Fechar a janela manda para a bandeja; as contas continuam rodando.
  janela.on('close', (e) => {
    if (saindo) return
    e.preventDefault()
    if (!cfg.monitor.avisarAoMinimizarBandeja || process.env.VIGIA_CAPTURA) {
      janela?.hide()
      return
    }
    if (confirmandoFechar || !janela || janela.isDestroyed()) return
    confirmandoFechar = true
    enviar('confirmar-fechar', null)
  })

  const avisarVisivel = () => enviar('janela-visivel', !!janela && janela.isVisible() && !janela.isMinimized())
  for (const ev of ['minimize', 'restore', 'hide', 'show'] as const) janela.on(ev as any, avisarVisivel)
  janela.on('focus', () => enviar('janela-focada', true))
  janela.on('blur', () => enviar('janela-focada', false))

  if (process.env.ELECTRON_RENDERER_URL) void janela.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void janela.loadFile(join(__dirname, '../renderer/index.html'))
}

function criarBandeja() {
  const tam = 16
  const px = Buffer.alloc(tam * tam * 4)
  for (let y = 0; y < tam; y++)
    for (let x = 0; x < tam; x++) {
      const dx = x - 7.5
      const dy = y - 7.5
      const d = Math.hypot(dx, dy)
      const i = (y * tam + x) * 4
      if (d > 7.5) continue
      let [r, g, b] = y < 7 ? [230, 60, 60] : [245, 245, 245]
      if (Math.abs(dy) < 1.2 || d > 6.6 || d < 2.4) [r, g, b] = [30, 30, 30]
      if (d < 1.4) [r, g, b] = [245, 245, 245]
      px[i] = b
      px[i + 1] = g
      px[i + 2] = r
      px[i + 3] = 255
    }
  const icone = nativeImage.createFromBitmap(px, { width: tam, height: tam })
  bandeja = new Tray(icone)
  bandeja.setToolTip('Vigia — contas rodando')
  montarMenuBandeja()
  bandeja.on('click', () => janela?.show())
}

// O menu muda com o estado da atualização (só aparece no Vigia instalado pelo .exe).
function montarMenuBandeja() {
  if (!bandeja) return
  const a = estadoAtualizacao
  const itensAtualizacao: Electron.MenuItemConstructorOptions[] =
    a.fase === 'desligado' || a.fase === 'codigo'
      ? []
      : [
        { type: 'separator' },
        a.fase === 'pronta'
          ? { label: `Reiniciar e atualizar para a ${a.nova}`, click: () => instalarAgora() }
          : {
            label:
              a.fase === 'baixando' ? `Baixando a versão ${a.nova}… ${a.progresso ?? 0}%` : a.fase === 'procurando' ? 'Procurando atualização…' : `Versão ${a.versao}${a.fase === 'em-dia' ? ' (em dia)' : a.fase === 'erro' ? ' (não consegui procurar)' : ''} · procurar agora`,
            enabled: a.fase !== 'baixando' && a.fase !== 'procurando',
            click: () => procurarAtualizacao(),
          },
      ]
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Vigia', click: () => janela?.show() },
      { label: 'Abrir logs (Ctrl+Shift+L)', click: () => abrirJanelaLogs(janela) },
      { label: 'Resetar páginas agora (libera memória)', click: () => anotar(reset.agora()) },
      ...itensAtualizacao,
      { type: 'separator' },
      {
        label: 'Sair (para todas as contas)',
        click: () => {
          saindo = true
          app.quit()
        },
      },
    ]),
  )
}

// Atalho Ctrl+Shift+L funciona em qualquer tela do Vigia, inclusive com foco dentro de um <webview> do jogo.
function registrarAtalhoLogs() {
  app.on('web-contents-created', (_e, wc) => {
    wc.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.control && input.shift && !input.alt && input.key.toLowerCase() === 'l') {
        event.preventDefault()
        abrirJanelaLogs(janela, true)
      }
    })
  })
}

function registrarIpc() {
  ipcMain.handle('config:obter', () => cfg)
  ipcMain.handle('config:salvar', (_e, novo: Config) => {
    registrarRemovidas(cfg.lives, novo.lives)
    cfg = novo
    salvarConfig(cfg)
    sincronizarMonitores()
    limparAntiSpam()
    aplicarInicioComWindows(cfg.monitor.abrirComWindows)
    setTimeout(ajustarLives, 0)
    return cfg
  })
  ipcMain.handle('webview:registrar', (_e, tipo: 'conta' | 'live', id: string, wcId: number) => {
    const wc = webContents.fromId(wcId)
    if (!wc) return
    if (tipo === 'conta') contas.get(id)?.anexar(wc)
    else lives.get(id)?.anexar(wc)
  })
  ipcMain.handle('conta:recarregar', (_e, id: string) => contas.get(id)?.recarregar(false))
  ipcMain.handle('conta:votar', (_e, id: string) => {
    const url = contas.get(id)?.urlParaVotar()
    if (!url) return false
    const nome = cfg.contas.find((c) => c.id === id)?.nome ?? id
    abrirJanelaVoto({ contaId: id, nome, url, preparar: prepararLoginDoGoogle })
    return true
  })
  ipcMain.handle('conta:capturar', (_e, id: string) => contas.get(id)?.capturar() ?? null)
  ipcMain.handle('live:recarregar', (_e, id: string) => lives.get(id)?.recarregar())
  ipcMain.handle('live:chat', (_e, id: string) => abrirChatDaLive(id))
  ipcMain.handle('live:checar', (_e, id: string) => verificador.checarAgora(id))
  ipcMain.handle('agente:perguntar', (_e, t: string) => perguntar(String(t).slice(0, 4000), (ev) => enviar('agente', ev)))
  ipcMain.handle('agente:parar', () => pararAgente())
  ipcMain.handle('agente:limpar', () => limparConversa())
  ipcMain.handle('agente:conversa', () => conversaParaTela())
  ipcMain.handle('agente:pronto', () => claudeInstalado())
  ipcMain.handle('lives:idledeck', () => livesDoIdleDeck())
  ipcMain.handle('live:login', (_e, p: Plataforma) => abrirLoginLive(p))
  ipcMain.handle('dados:abrir', () => shell.openPath(pastaDados()))
  ipcMain.handle('estatisticas:obter', () => estatisticas())
  ipcMain.handle('eventos:obter', () => eventos)
  ipcMain.handle('mercado:avisos', () => avisosMercado())
  ipcMain.handle('meta:obter', (_e, forcar?: boolean) => obterMeta(!!forcar))
  ipcMain.handle('pvp:contas', () => ({ estado: estadoPvp(), pokemons: meusPokemons() }))
  ipcMain.handle('calculadora:meusPokemons', () => meusPokemons())
  ipcMain.handle('calculadora:especies', () => especiesObservadas())
  ipcMain.handle('calculadora:avaliar', (_e, alvo: AlvoAvaliacao) => avaliarPrecoMercado(alvo))
  ipcMain.handle('calculadora:buscarHistorico', (_e, alvo: PedidoHistoricoMercado) => {
    const conectadas = [...contas.values()]
      .filter((m) => m.estado === 'ok' && m.wc && !m.wc.isDestroyed())
      .map((m) => ({ nome: m.conta.nome, enviarWs: (p: Record<string, unknown>) => m.enviarWs(p) }))
    return solicitarHistoricoMercado(alvo, conectadas)
  })
  ipcMain.handle('calc:carregar', (_e, forcar?: boolean) => carregarMotorCalc(!!forcar))
  ipcMain.handle('calc:especies', () => listarEspeciesCalc())
  ipcMain.handle('calc:lerFicha', (_e, texto: string) => lerFichaCalc(texto))
  ipcMain.handle('calc:simular', (_e, pk: CalcEntradaPk) => simularCalc(pk))
  ipcMain.handle('calc:preco', (_e, pk: CalcEntradaPk) => precoCalc(pk))
  ipcMain.handle('calc:comparar', (_e, pedido: CalcPedidoComparacao) => compararCalc(pedido))
  ipcMain.handle('hunt:carregar', (_e, forcar?: boolean) => carregarMotorHunt(!!forcar))
  ipcMain.handle('hunt:analisar', (_e, pedido: HuntPedidoAnalise) => analisarHunts(pedido))
  ipcMain.handle('hunt:contas', () => {
    const twitchTocando = [...lives.values()].some((l) => l.live.plataforma === 'twitch' && l.status().estado === 'tocando')
    const kickTocando = [...lives.values()].some((l) => l.live.plataforma === 'kick' && l.status().estado === 'tocando')
    return contasHuntObservadas().map((c) => ({
      ...c,
      twitch: c.twitch || twitchTocando,
      kick: c.kick || kickTocando,
    }))
  })
  ipcMain.handle('janela:responderFechar', (_e, acao: 'bandeja' | 'sair' | 'cancelar', naoMostrarMais: boolean) => {
    confirmandoFechar = false
    if (acao === 'cancelar') return
    if (naoMostrarMais && cfg.monitor.avisarAoMinimizarBandeja) {
      aplicarConfig({ ...cfg, monitor: { ...cfg.monitor, avisarAoMinimizarBandeja: false } })
    }
    if (acao === 'sair') {
      saindo = true
      app.quit()
    } else if (janela && !janela.isDestroyed()) {
      janela.hide()
    }
  })
  ipcMain.handle('reset:agora', () => reset.agora())
  ipcMain.handle('atualizacao:procurar', () => procurarAtualizacao())
  ipcMain.handle('atualizacao:instalar', () => instalarAgora())
  ipcMain.handle('alerta:testar', async () => {
    limparAntiSpam()
    const r = await alertar(cfg, { titulo: 'Vigia: teste de alerta', texto: 'Se você está lendo isso, os alertas estão funcionando.', chave: 'teste' }, () =>
      enviar('tocar-som', null),
    )
    return r.length ? `Enviado: ${r.join(', ')}` : 'Nenhum canal de alerta ligado.'
  })
}

function statusDaLive(l: MonitorLive): StatusLive {
  const v = verificador.status(l.live)
  const s = l.status()
  return { ...s, ...v, ...auditor.status(l.live), ...rodizio.status(l.live.id, v.fase === 'no-ar'), estado: v.fase && v.fase !== 'no-ar' ? 'offline' : s.estado }
}

// Nome de cada processo para o consumo.json: qual conta, qual live, a interface, o vídeo (GPU)...
function rotuloDoProcesso() {
  const nomes = new Map<number, string>()
  const por = (wc: Electron.WebContents | null | undefined, nome: string) => {
    if (!wc || wc.isDestroyed()) return
    const pid = wc.getOSProcessId()
    nomes.set(pid, nomes.has(pid) ? `${nomes.get(pid)} + ${nome}` : nome)
  }
  for (const [id, m] of contas) por(m.wc, `conta ${cfg.contas.find((c) => c.id === id)?.nome ?? id}`)
  for (const l of lives.values()) por(l.wc, `live ${l.live.plataforma}:${l.live.canal}`)
  por(janela?.webContents, 'interface do Vigia')
  const TIPO: Record<string, string> = { Browser: 'processo principal', GPU: 'vídeo e desenho (GPU)', Utility: 'serviços (rede, áudio)', Tab: 'outras páginas (verificador, auditor, login)' }
  return (pid: number, tipo: string) => nomes.get(pid) ?? TIPO[tipo] ?? tipo
}

function emitirStatus() {
  const st: StatusGeral = {
    contas: {},
    lives: {},
    loginsLives: obterLoginsLives(),
    memoriaTotalMB: 0,
    cpuTotal: 0,
    tiposDeMensagem: amostrador.total,
    oficiais,
    modoJogo: modoJogo.jogo,
    atualizacao: { ...estadoAtualizacao },
    reset: reset.estado(),
  }
  for (const [id, m] of contas) st.contas[id] = m.status() as StatusConta
  for (const [id, l] of lives) st.lives[id] = statusDaLive(l)
  for (const m of ultimaMedicao()) {
    st.memoriaTotalMB += (m.memory.workingSetSize ?? 0) / 1024
    st.cpuTotal += m.cpu.percentCPUUsage
  }
  st.memoriaTotalMB = Math.round(st.memoriaTotalMB)
  st.cpuTotal = Math.round(st.cpuTotal * 10) / 10
  enviar('status', st)
  bandeja?.setToolTip(`Vigia — ${Object.values(st.contas).filter((c) => c.estado === 'ok').length}/${cfg.contas.filter((c) => c.ativa).length} contas rodando · ${(st.memoriaTotalMB / 1024).toFixed(1)} GB`)
}

function laco() {
  const INTERVALO_S = 5
  let voltas = 0
  let ultimaVolta = Date.now()
  setInterval(() => {
    const agora = Date.now()
    if (agora - ultimaVolta > 60_000) anotar(`AVISO o laço principal ficou parado ${Math.round((agora - ultimaVolta) / 60_000)} min (o Vigia congelou ou o Windows o suspendeu).`)
    ultimaVolta = agora
    voltas++
    if (voltas % 3 === 0) bater()
    const medicao = medirProcessos() // uma medição de CPU/memória por ciclo, usada pelo status de todas as contas e lives
    somarConsumo(rotuloDoProcesso(), medicao)
    if (voltas % 60 === 0) gravarConsumo() // a cada 5 min
    for (const m of contas.values()) m.tique(INTERVALO_S)
    for (const l of lives.values()) l.tique()
    verificador.tique(
      cfg.lives,
      (id) => {
        const m = lives.get(id)
        return m?.wc && !m.wc.isDestroyed() ? m.status().estado : undefined
      },
      cfg.livesOpcoes.minutosEntreChecagens,
    )
    const op = cfg.livesOpcoes
    const jogando = !!modoJogo.jogo
    rodizio.tique(cfg.lives, { twitch: jogando ? 0 : op.maxTocandoTwitch, kick: jogando ? 0 : op.maxTocandoKick }, op.rodizioMinutos, {
      noAr: (l) => verificador.status(l).fase === 'no-ar',
      assistidoHojeS: (l) => verificador.status(l).assistidoHojeS ?? 0,
      ganhoDesde: (l, t) => auditor.ganhoDesde(l, t),
    })
    auditor.tique(cfg.lives, (id) => {
      const l = cfg.lives.find((x) => x.id === id)
      return !jogando && !!l && verificador.status(l).fase === 'no-ar' && lives.get(id)?.status().estado === 'tocando'
    })
    reset.tique()
    if (voltas % 3 === 0) for (const l of lives.values()) void l.verificar()
    if (voltas % 12 === 0) {
      for (const m of contas.values()) void m.vigiarTextos()
      void atualizarLoginsLives()
      amostrador.salvar()
      verificador.salvar()
      salvarObservatorio()
      ajustarLives()
      gravarJson(join(pastaDados(), 'lives-diag.json'), { em: new Date().toISOString(), lives: [...lives.values()].map((l) => ({ canal: `${l.live.plataforma}:${l.live.canal}`, ...statusDaLive(l) })) })
    }
    if (voltas % 6 === 0) persistirEstatisticas()
    emitirStatus()
  }, INTERVALO_S * 1000)
}

const janelasDeChat = new Map<string, BrowserWindow>()
function abrirChatDaLive(id: string) {
  const l = cfg.lives.find((x) => x.id === id)
  if (!l) return
  const aberta = janelasDeChat.get(id)
  if (aberta && !aberta.isDestroyed()) {
    aberta.show()
    aberta.focus()
    return
  }
  const w = new BrowserWindow({
    width: 1180,
    height: 820,
    title: `Chat e pontos — ${l.canal} (${l.plataforma === 'twitch' ? 'Twitch' : 'Kick'})`,
    autoHideMenuBar: true,
    backgroundColor: '#18181b',
    webPreferences: { partition: particaoDaLive(l), contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' },
  })
  w.webContents.setAudioMuted(true)
  w.webContents.setWindowOpenHandler((d) => tratarPopup(d, false))
  void w.loadURL(paginaDoCanal(l))
  janelasDeChat.set(id, w)
  w.on('closed', () => janelasDeChat.delete(id))
}

function recarregarLivesDaPlataforma(p: Plataforma) {
  for (const l of lives.values()) if (l.live.plataforma === p) l.recarregar()
}

function abrirLoginInterno(p: Plataforma) {
  const w = new BrowserWindow({
    width: 520,
    height: 760,
    title: `Entrar na ${p === 'twitch' ? 'Twitch' : 'Kick'}`,
    autoHideMenuBar: true,
    parent: janela ?? undefined,
    webPreferences: { partition: `persist:live-${p}`, contextIsolation: true, nodeIntegration: false },
  })
  w.webContents.setWindowOpenHandler((d) => tratarPopup(d, false))
  void w.loadURL(p === 'twitch' ? 'https://www.twitch.tv/login' : 'https://kick.com/')
  w.on('closed', () => {
    void atualizarLoginsLives().then(() => {
      recarregarLivesDaPlataforma(p)
      emitirStatus()
    })
  })
}

function iniciarLoginPlataforma(p: Plataforma) {
  void loginViaNavegadorReal(p, (texto, nivel = 'info') => {
    ganchos.evento({ nivel, texto })
  }).then((res) => {
    if (res === 'ok') {
      recarregarLivesDaPlataforma(p)
      emitirStatus()
    } else if (res === 'sem-navegador') {
      abrirLoginInterno(p)
    }
  })
}

async function abrirLoginLive(p: Plataforma) {
  const atual = obterLoginsLives()[p]
  const nomePlat = p === 'twitch' ? 'Twitch' : 'Kick'
  if (atual.logado && janela && !janela.isDestroyed()) {
    const { response } = await dialog.showMessageBox(janela, {
      type: 'question',
      title: `Conta da ${nomePlat}`,
      message: `Você já está logado na ${nomePlat}${atual.usuario ? ` como ${atual.usuario}` : ''}.`,
      detail: 'Escolha se deseja trocar para outra conta ou desconectar esta sessão no Vigia.',
      buttons: ['Trocar conta', 'Desconectar', 'Cancelar'],
      defaultId: 2,
      cancelId: 2,
    })
    if (response === 2) return
    await desconectarLive(p)
    recarregarLivesDaPlataforma(p)
    emitirStatus()
    if (response === 1) {
      ganchos.evento({ nivel: 'info', texto: `Conta da ${nomePlat} desconectada no Vigia.` })
      return
    }
  }
  iniciarLoginPlataforma(p)
}

app.on('second-instance', () => {
  janela?.show()
  janela?.focus()
})

const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
const ehGoogle = (url: string) => /^https:\/\/([a-z0-9-]+\.)*(google\.com|gstatic\.com|googleusercontent\.com)(\/|$)/i.test(url)
// Sessões onde o login do Google precisa passar (lives e os navegadores de voto de cada conta).
const sessoesGoogle = new Set<Electron.Session>()
let arqGoogleComoFirefox = ''
function prepararLoginDoGoogle(s: Electron.Session) {
  if (sessoesGoogle.has(s)) return
  sessoesGoogle.add(s)
  s.setUserAgent(userAgentDeChrome())
  s.webRequest.onBeforeSendHeaders({ urls: ['https://*.google.com/*', 'https://*.gstatic.com/*', 'https://*.googleusercontent.com/*'] }, (d, cb) => {
      const h: Record<string, string> = { ...d.requestHeaders, 'User-Agent': UA_FIREFOX }
      for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k]
      cb({ requestHeaders: h })
    })
  if (arqGoogleComoFirefox) s.registerPreloadScript({ type: 'frame', filePath: arqGoogleComoFirefox })
}
function liberarLoginDoGoogle() {
  app.on('web-contents-created', (_e, wc) => {
    if (!sessoesGoogle.has(wc.session)) return
    wc.on('did-start-navigation', (d: any) => {
      if (!d?.isMainFrame || d.isSameDocument) return
      const alvo = ehGoogle(d.url) ? UA_FIREFOX : userAgentDeChrome()
      if (wc.getUserAgent() !== alvo) wc.setUserAgent(alvo)
    })
  })
  arqGoogleComoFirefox = join(app.getPath('userData'), 'google-como-firefox.js')
  writeFileSync(
    arqGoogleComoFirefox,
    `if (/(^|\\.)(google\\.com|gstatic\\.com)$/i.test(location.hostname)) {
  require('electron').webFrame.executeJavaScript("try { Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined, configurable: true }) } catch (e) {}")
}\n`,
  )
  for (const p of ['persist:live-twitch', 'persist:live-kick']) prepararLoginDoGoogle(session.fromPartition(p))
}

function userAgentDeChrome() {
  return app.userAgentFallback.replace(/\s+Electron\/\S+/i, '').replace(/\s+vigia\/\S+/i, '')
}

app.whenReady().then(() => {
  app.setAppUserModelId('Vigia')
  iniciarCapturaConsole()
  registrarAtalhoLogs()
  const ua = userAgentDeChrome()
  for (const p of ['persist:live-twitch', 'persist:live-kick', 'persist:verificador-kick']) session.fromPartition(p).setUserAgent(ua)
  liberarLoginDoGoogle()
  if (!process.env.VIGIA_SEM_ENXUGAR) enxugarSessoesDasLives(['persist:live-twitch', 'persist:live-kick', 'persist:verificador-kick'])
  powerSaveBlocker.start('prevent-app-suspension')
  sincronizarMonitores()
  registrarIpc()
  criarJanela()
  criarBandeja()
  laco()
  void atualizarLoginsLives().then(() => emitirStatus())
  anotar(`Vigia aberto (pid ${process.pid})${process.argv.includes('--auto') ? ' pelo Windows, ao ligar o PC' : ''}.`)
  iniciarGuarda()
  modoJogo.iniciar()
  semearDoCatalogo(pastaLeitura())
  const refeito = reprocessarSeNecessario()
  if (refeito) anotar(`PvP: ${refeito.refeitas} partidas resumidas de novo com os lados corrigidos (${refeito.semReplay} sem replay; ${refeito.duvidosas} duvidosas).`)
  aplicarInicioComWindows(cfg.monitor.abrirComWindows)
  iniciarAtualizador({
    avisar: (titulo, texto) => ganchos.alerta(titulo, texto, 'atualizacao'),
    jogando: () => !!modoJogo.jogo,
    mudou: () => {
      montarMenuBandeja()
      emitirStatus()
    },
  })
  for (const ev of ['suspend', 'resume', 'lock-screen', 'unlock-screen', 'on-ac', 'on-battery', 'shutdown'] as const)
    powerMonitor.on(ev as any, () => anotar(`Windows: ${ev}`))
  app.on('render-process-gone', (_e, wc, d) => anotar(`Página caiu (${d.reason}, código ${d.exitCode}): ${wc.getURL().slice(0, 80)}`))
  app.on('child-process-gone', (_e, d) => anotar(`Processo ${d.type}${d.name ? ' ' + d.name : ''} caiu (${d.reason}, código ${d.exitCode})`))
  janela?.on('unresponsive', () => anotar('AVISO a janela do Vigia parou de responder.'))
  janela?.on('responsive', () => anotar('A janela do Vigia voltou a responder.'))
  if (process.env.VIGIA_CAPTURA) void capturasDeTeste(process.env.VIGIA_CAPTURA)
})

const hostsVistos: Record<string, number> = {}
function contarHostsDasLives() {
  for (const p of ['persist:live-twitch', 'persist:live-kick'])
    session.fromPartition(p).webRequest.onCompleted((d) => {
      try {
        const h = `${p.slice(13)} ${new URL(d.url).hostname} ${d.resourceType}`
        hostsVistos[h] = (hostsVistos[h] ?? 0) + 1
      } catch {
        /* url estranha */
      }
    })
}

async function capturasDeTeste(pasta: string) {
  if (process.env.VIGIA_HOSTS) contarHostsDasLives()
  const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
  await espera(6000)
  const c0 = cfg.contas[0]
  if (process.env.VIGIA_SIMULAR_MERCADO && c0)
    ganchos.mensagem(c0, {
      t: 'mercado.favPreco',
      fora: false,
      avisos: [
        { anuncio: { preco: 1_850_000, moeda: 'gold', ficha: { nome: 'Garchomp', speciesId: 445, shiny: true, level: 312 } }, de: { preco: 2_400_000, moeda: 'gold' } },
        { anuncio: { preco: 95, moeda: 'orb', ficha: { nome: 'Dragonite', speciesId: 149, shiny: false } }, de: { preco: 80, moeda: 'orb' } },
      ],
    })
  if (process.env.VIGIA_SIMULAR_OFICIAIS && c0) {
    const ms = JSON.parse(readFileSync(process.env.VIGIA_SIMULAR_OFICIAIS, 'utf8'))
    for (const m of Array.isArray(ms) ? ms : [ms]) if (deveRepassar(String(m?.t ?? ''), JSON.stringify(m))) ganchos.mensagem(c0, m)
  }
  const abas = (process.env.VIGIA_ABAS ?? 'Contas,PvP,Painel,Config').split(',')
  const statusLives = () => ({
    lista: cfg.lives.map((l) => `${l.plataforma}:${l.canal}${l.auto ? '*' : ''}${l.ativa ? '' : '(pausada)'}`),
    ...Object.fromEntries([...lives].map(([id, l]) => [`${l.live.plataforma}:${l.live.canal}`, { ...statusDaLive(l), id }])),
  })
  const historico: unknown[] = []
  let sufixo = ''
  for (const aba of abas) {
    if (aba.startsWith('link=')) {
      tratarPopup({ url: aba.slice(5) })
      await espera(2500)
      writeFileSync(join(pasta, `link_${historico.length}.png`), (await janela!.webContents.capturePage()).toPNG())
      historico.push({ apos: aba, lives: statusLives() })
      continue
    }
    if (aba.startsWith('chat=')) {
      const [p, c] = aba.slice(5).split(':')
      const l = cfg.lives.find((x) => x.plataforma === p && x.canal === c)
      if (l) {
        abrirChatDaLive(l.id)
        await espera(12000)
        const w = janelasDeChat.get(l.id)
        if (w) writeFileSync(join(pasta, `chat_${p}_${c}.png`), (await w.webContents.capturePage()).toPNG())
        w?.close()
      }
      continue
    }
    if (aba === 'agente-teste') {
      const pastaAm = process.env.VIGIA_AMOSTRAS
      if (pastaAm)
        for (const f of ['market.json', 'mercado.favPreco.json', 'welcome.json'])
          try {
            observar('teste', JSON.parse(readFileSync(join(pastaAm, f), 'utf8')))
          } catch {
            /* amostra ausente */
          }
      writeFileSync(join(pasta, 'agente-teste.json'), JSON.stringify(await testarFerramentas(), null, 1))
      continue
    }
    if (aba === 'fora' || aba === 'dentro') {
      enviar('janela-focada', aba === 'dentro')
      await espera(1000)
      continue
    }
    if (aba === 'memoria') {
      const m = app.getAppMetrics().map((x) => ({ pid: x.pid, tipo: x.type, mb: Math.round((x.memory.workingSetSize ?? 0) / 1024) }))
      historico.push({ apos: aba, processos: m.length, totalMb: m.reduce((s, x) => s + x.mb, 0), hosts: hostsVistos, bloqueados })
      continue
    }
    if (/^cpu\d+$/.test(aba)) {
      // cpuN: CPU de cada processo durante N s (% de 1 núcleo), com o que roda em cada um.
      const dono = new Map<number, string>()
      for (const w of webContents.getAllWebContents()) {
        const u = w.getURL()
        const rot = u.startsWith('file:') ? (u.includes('renderer') ? 'interface' : 'conta') : u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)
        dono.set(w.getOSProcessId(), dono.has(w.getOSProcessId()) ? `${dono.get(w.getOSProcessId())} + ${rot}` : rot)
      }
      app.getAppMetrics()
      await espera(Number(aba.slice(3)) * 1000)
      const m = app.getAppMetrics().map((x) => ({ tipo: x.type, roda: dono.get(x.pid), cpu: Math.round(x.cpu.percentCPUUsage * 10) / 10 }))
      historico.push({ apos: aba, cpuTotal: Math.round(m.reduce((s, x) => s + x.cpu, 0) * 10) / 10, cpu: m.sort((a, b) => b.cpu - a.cpu), lives: statusLives() })
      continue
    }
    if (aba.startsWith('tamanho=')) {
      const [w, h] = aba.slice(8).split('x').map(Number)
      janela!.setMinimumSize(320, 240)
      janela!.setSize(w, h)
      sufixo = `_${w}x${h}`
      await espera(800)
      continue
    }
    if (aba.startsWith('rolar=')) {
      // Rola a página atual até o texto pedido (ex.: rolar=Reset das páginas) e tira o print com esse sufixo.
      const alvo = JSON.stringify(decodeURIComponent(aba.slice(6)))
      await janela!.webContents.executeJavaScript(`[...document.querySelectorAll('h2')].find((h) => h.textContent.includes(${alvo}))?.scrollIntoView({ block: 'start' })`)
      await espera(500)
      writeFileSync(join(pasta, `rolar_${aba.slice(6).replace(/[^a-z0-9]+/gi, '_')}.png`), (await janela!.webContents.capturePage()).toPNG())
      continue
    }
    if (aba.startsWith('voto=')) {
      // Abre o navegador de voto da 1ª conta, tira print, fecha e confere se o processo dele saiu.
      const c = cfg.contas[0]
      const pids = () => new Set(app.getAppMetrics().map((x) => x.pid))
      const antes = pids()
      abrirJanelaVoto({ contaId: c.id, nome: c.nome, url: aba.slice(5), preparar: prepararLoginDoGoogle })
      await espera(9000)
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.session.storagePath?.includes('voto-'))
      if (w) writeFileSync(join(pasta, 'voto.png'), (await w.webContents.capturePage()).toPNG())
      const novos = [...pids()].filter((p) => !antes.has(p))
      const particao = w?.webContents.session.storagePath ?? null
      const titulo = w?.getTitle() ?? null
      w?.close()
      await espera(4000)
      const depois = pids()
      historico.push({ apos: 'voto', janela: !!w, titulo, particao, processosNovos: novos.length, sobraramDepoisDeFechar: novos.filter((p) => depois.has(p)).length })
      continue
    }
    if (aba.startsWith('esperar')) {
      await espera(Number(aba.slice(7)) * 1000)
      historico.push({ apos: aba, lives: statusLives() })
      continue
    }
    const [nome, sub] = aba.split(':')
    await janela!.webContents.executeJavaScript(
      `[...document.querySelectorAll('.menu button')].find(b => b.textContent.includes(${JSON.stringify(nome)}))?.click()`,
    )
    await espera(1500)
    if (sub)
      await janela!.webContents.executeJavaScript(
        `[...document.querySelectorAll('.pvp-topo button, .sub-abas button')].find(b => b.textContent.includes(${JSON.stringify(sub)}))?.click()`,
      )
    await espera(sub ? 2500 : 4000)
    writeFileSync(join(pasta, `${aba.replace(/[^a-z0-9]+/gi, '_')}${sufixo}.png`), (await janela!.webContents.capturePage()).toPNG())
    historico.push({ apos: aba, lives: statusLives() })
  }
  writeFileSync(join(pasta, 'status.json'), JSON.stringify(historico, null, 1))
  saindo = true
  app.quit()
}

app.on('before-quit', () => {
  anotar('Saindo pelo Sair (o guarda não reabre).')
  bater(true)
  saindo = true
  persistirEstatisticas()
  amostrador.salvar()
  verificador.salvar()
  salvarObservatorio()
  for (const m of contas.values()) m.desanexar()
})

app.on('window-all-closed', () => {
  // Só sai pela bandeja.
})
