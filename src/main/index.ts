import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerMonitor, powerSaveBlocker, session, shell, Tray, webContents } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config, Evento, Plataforma, StatusConta, StatusGeral, StatusLive } from '@shared/types'
import { amostrador, pastaLeitura } from './amostras'
import { alertar, limparAntiSpam } from './alertas'
import { avisosMercado, formatarPreco, lerMensagem, lerOficiais } from './leitor'
import { obterMeta } from './meta'
import { deveRepassar, linksDeLive, MonitorConta, MonitorLive, tratarPopup, type Ganchos } from './monitor'
import { paginaDoCanal, particaoDaLive } from '@shared/lives'
import { livesDoIdleDeck } from './idledeck'
import { Verificador } from './verificador'
import { AuditorPontos } from './pontos'
import { Rodizio } from './rodizio'
import { meusPokemons, observar, salvarObservatorio } from './observatorio'
import { claudeInstalado, conversaParaTela, limparConversa, pararAgente, perguntar, testarFerramentas } from './agente'
import { ajustarAutomaticas, atualizarOficiais, comLiveAberta, oficiais, registrarRemovidas } from './oficiais'
import { abrirJanelaLogs, anotar, aplicarInicioComWindows, bater, iniciarCapturaConsole, iniciarGuarda } from './diario'
import { ModoJogo } from './modojogo'
import { definirContas, estadoPvp, registrarPvp, reprocessarSeNecessario, semearDoCatalogo } from './pvp'
import { bloqueados, enxugarSessoesDasLives } from './enxuto'
import { estatisticas, gravarJson, lerConfig, pastaDados, persistirEstatisticas, salvarConfig } from './store'

// Pasta de dados alternativa (testes): VIGIA_DADOS=<pasta>.
if (process.env.VIGIA_DADOS) app.setPath('userData', process.env.VIGIA_DADOS)

// Uma instância só: abrir de novo traz a janela existente para a frente.
if (!app.requestSingleInstanceLock()) app.quit()

// Erro não tratado no processo principal: o padrão do Electron é abrir uma caixa "A JavaScript error occurred" que
// TRAVA o Vigia inteiro até alguém clicar em OK (contas e lives param). Aqui só anota no diário e segue.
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
// O PvP acha o lado do usuário pelo nick: os nomes das contas no Vigia são os nicks no jogo.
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
    observar(conta.nome, msg)
    registrarPvp(conta.nome, msg)
    const ofs = lerOficiais(msg)
    if (ofs) {
      atualizarOficiais(ofs)
      // O jogo diz que um canal seu está no ar: checa já, sem esperar o próximo ciclo.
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

// Canais fora do ar ficam sem página; o verificador checa de tempos em tempos e avisa quando entram/saem.
const verificador = new Verificador(
  (l, c) => {
    const nome = `${l.canal} (${l.plataforma === 'twitch' ? 'Twitch' : 'Kick'})`
    ganchos.evento({ nivel: 'info', texto: `${nome} entrou ao vivo${c.titulo ? `: ${c.titulo}` : ''}` })
    if (cfg.livesOpcoes.avisarAoVivo) ganchos.alerta(`🔴 ${nome} está ao vivo`, c.titulo ?? 'O Vigia já abriu a live para pontuar.', `ao-vivo-${l.id}`)
  },
  (l) => ganchos.evento({ nivel: 'info', texto: `${l.canal} (${l.plataforma === 'twitch' ? 'Twitch' : 'Kick'}) saiu do ar; voltou a só checar` }),
)

// Lê o saldo de pontos (página completa escondida, uma live por vez, a cada 20 min por canal).
const auditor = new AuditorPontos()
// Quais lives no ar ficam com o player aberto (o resto espera na fila).
const rodizio = new Rodizio()
// Modo jogo: com o CS2 (ou outro da lista) aberto, pausa as lives e põe o Vigia em prioridade baixa.
const modoJogo = new ModoJogo(
  () => cfg.modoJogo,
  (jogo) => {
    const texto = jogo ? `Modo jogo ligado (${jogo} aberto): lives pausadas, Vigia em prioridade baixa. As contas seguem farmando.` : 'Modo jogo desligado (o jogo fechou): lives e prioridade voltaram ao normal.'
    ganchos.evento({ nivel: 'info', texto })
  },
)

// O main mudou a config sozinho (live aberta pelo jogo, modo "seguir oficiais"): salva e avisa a interface.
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

// Clicou num streamer na lista "Twitch/Kick ao vivo" de dentro do jogo: abre na tela de Lives.
linksDeLive.abrir = (p, canal) => {
  const r = comLiveAberta(cfg, p, canal)
  aplicarConfig({ ...cfg, lives: r.lives })
  ajustarLives() // no modo automático, abre espaço fechando a automática com menos espectadores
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
    minWidth: 640, // cabe em meia tela (encaixe do Windows) até em monitor 1366
    minHeight: 480,
    title: 'Vigia',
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

  // Nos testes (VIGIA_CAPTURA) a janela abre fora da tela: nada aparece para quem está usando o PC.
  if (process.env.VIGIA_CAPTURA) janela.setPosition(-6000, 0)
  janela.once('ready-to-show', () => (process.env.VIGIA_CAPTURA ? janela?.showInactive() : janela?.show()))

  // Endurece os <webview>: sem Node, sem preload de terceiros, isolamento ligado.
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
    void dialog
      .showMessageBox(janela, {
        type: 'info',
        title: 'Vigia continua rodando',
        message: 'O Vigia não foi fechado de verdade',
        detail:
          'Ao clicar no X, a janela é minimizada para a bandeja do sistema (ícone da pokébola perto do relógio) e suas contas continuam rodando.\n\nPara encerrar tudo, clique com o botão direito no ícone da bandeja e escolha "Sair" — ou use "Sair de verdade" abaixo.',
        buttons: ['Continuar na bandeja', 'Sair de verdade', 'Cancelar'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: 'Nunca mais mostrar este aviso',
        checkboxChecked: false,
      })
      .then(({ response, checkboxChecked }) => {
        if (response === 2) return
        if (checkboxChecked && cfg.monitor.avisarAoMinimizarBandeja) {
          aplicarConfig({ ...cfg, monitor: { ...cfg.monitor, avisarAoMinimizarBandeja: false } })
        }
        if (response === 1) {
          saindo = true
          app.quit()
        } else if (janela && !janela.isDestroyed()) {
          janela.hide()
        }
      })
      .finally(() => {
        confirmandoFechar = false
      })
  })

  // Avisa a interface quando a janela some (minimizada/bandeja): ela esconde as abas para não desenhar à toa.
  const avisarVisivel = () => enviar('janela-visivel', !!janela && janela.isVisible() && !janela.isMinimized())
  for (const ev of ['minimize', 'restore', 'hide', 'show'] as const) janela.on(ev as any, avisarVisivel)
  // Avisa quando você está em outro programa: as contas param de desenhar (viram print) até você voltar ao Vigia.
  janela.on('focus', () => enviar('janela-focada', true))
  janela.on('blur', () => enviar('janela-focada', false))

  if (process.env.ELECTRON_RENDERER_URL) void janela.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void janela.loadFile(join(__dirname, '../renderer/index.html'))
}

function criarBandeja() {
  // Ícone simples 16x16 desenhado em memória (pokébola).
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
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Vigia', click: () => janela?.show() },
      { label: 'Abrir logs (Ctrl+Shift+L)', click: () => abrirJanelaLogs(janela) },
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
  bandeja.on('click', () => janela?.show())
}

// Atalho Ctrl+Shift+L funciona em qualquer tela do Vigia, inclusive com o foco dentro de um <webview> do jogo.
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
    setTimeout(ajustarLives, 0) // ligou o modo / mudou o limite: aplica já
    return cfg
  })
  ipcMain.handle('webview:registrar', (_e, tipo: 'conta' | 'live', id: string, wcId: number) => {
    const wc = webContents.fromId(wcId)
    if (!wc) return
    if (tipo === 'conta') contas.get(id)?.anexar(wc)
    else lives.get(id)?.anexar(wc)
  })
  ipcMain.handle('conta:recarregar', (_e, id: string) => contas.get(id)?.recarregar(false))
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
  ipcMain.handle('alerta:testar', async () => {
    limparAntiSpam()
    const r = await alertar(cfg, { titulo: 'Vigia: teste de alerta', texto: 'Se você está lendo isso, os alertas estão funcionando.', chave: 'teste' }, () =>
      enviar('tocar-som', null),
    )
    return r.length ? `Enviado: ${r.join(', ')}` : 'Nenhum canal de alerta ligado.'
  })
}

// Status da live = página (monitor) + verificador. Fora do ar não há página: o estado vira 'offline'.
function statusDaLive(l: MonitorLive): StatusLive {
  const v = verificador.status(l.live)
  const s = l.status()
  return { ...s, ...v, ...auditor.status(l.live), ...rodizio.status(l.live.id, v.fase === 'no-ar'), estado: v.fase && v.fase !== 'no-ar' ? 'offline' : s.estado }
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
    if (voltas % 3 === 0) bater() // "estou vivo" para o guarda (a cada 15 s)
    for (const m of contas.values()) m.tique(INTERVALO_S)
    for (const l of lives.values()) l.tique()
    // Estado da página só de quem tem player aberto (na fila = sem página = undefined).
    verificador.tique(
      cfg.lives,
      (id) => {
        const m = lives.get(id)
        return m?.wc && !m.wc.isDestroyed() ? m.status().estado : undefined
      },
      cfg.livesOpcoes.minutosEntreChecagens,
    )
    const op = cfg.livesOpcoes
    const jogando = !!modoJogo.jogo // modo jogo: nenhuma live com player aberto (todas na fila)
    rodizio.tique(cfg.lives, { twitch: jogando ? 0 : op.maxTocandoTwitch, kick: jogando ? 0 : op.maxTocandoKick }, op.rodizioMinutos, {
      noAr: (l) => verificador.status(l).fase === 'no-ar',
      assistidoHojeS: (l) => verificador.status(l).assistidoHojeS ?? 0,
      ganhoDesde: (l, t) => auditor.ganhoDesde(l, t),
    })
    auditor.tique(cfg.lives, (id) => {
      const l = cfg.lives.find((x) => x.id === id)
      return !jogando && !!l && verificador.status(l).fase === 'no-ar' && lives.get(id)?.status().estado === 'tocando'
    })
    if (voltas % 3 === 0) for (const l of lives.values()) void l.verificar() // a cada 15 s
    if (voltas % 12 === 0) {
      for (const m of contas.values()) void m.vigiarTextos() // a cada 1 min
      amostrador.salvar()
      verificador.salvar()
      salvarObservatorio()
      ajustarLives()
      // Diagnóstico das lives (onde cada página está, avisos na tela, pontos): para conferir de fora.
      gravarJson(join(pastaDados(), 'lives-diag.json'), { em: new Date().toISOString(), lives: [...lives.values()].map((l) => ({ canal: `${l.live.plataforma}:${l.live.canal}`, ...statusDaLive(l) })) })
    }
    if (voltas % 6 === 0) persistirEstatisticas() // a cada 30 s
    const st: StatusGeral = { contas: {}, lives: {}, memoriaTotalMB: 0, cpuTotal: 0, tiposDeMensagem: amostrador.total, oficiais, modoJogo: modoJogo.jogo }
    for (const [id, m] of contas) st.contas[id] = m.status() as StatusConta
    for (const [id, l] of lives) st.lives[id] = statusDaLive(l)
    for (const m of app.getAppMetrics()) {
      st.memoriaTotalMB += (m.memory.workingSetSize ?? 0) / 1024
      st.cpuTotal += m.cpu.percentCPUUsage
    }
    st.memoriaTotalMB = Math.round(st.memoriaTotalMB)
    st.cpuTotal = Math.round(st.cpuTotal * 10) / 10
    enviar('status', st)
    bandeja?.setToolTip(`Vigia — ${Object.values(st.contas).filter((c) => c.estado === 'ok').length}/${cfg.contas.filter((c) => c.ativa).length} contas rodando · ${(st.memoriaTotalMB / 1024).toFixed(1)} GB`)
  }, INTERVALO_S * 1000)
}

// Janela de login da Twitch/Kick na mesma sessão das lives (o login pelo Google abre como pop-up permitido).
// "Chat e pontos": a página completa do canal numa janela, na mesma sessão (já logada). Só existe enquanto aberta.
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
  w.webContents.setAudioMuted(true) // o player leve já está tocando; aqui é só para o chat e a troca de pontos
  w.webContents.setWindowOpenHandler((d) => tratarPopup(d, false))
  void w.loadURL(paginaDoCanal(l))
  janelasDeChat.set(id, w)
  w.on('closed', () => janelasDeChat.delete(id))
}

function abrirLoginLive(p: Plataforma) {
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
    // Recarrega as lives dessa plataforma para entrarem logadas.
    for (const l of lives.values()) if (l.live.plataforma === p) l.recarregar()
  })
}

app.on('second-instance', () => {
  janela?.show()
  janela?.focus()
})

// Login com Google (Kick/Twitch): o Google recusa janelas embutidas em apps ("site/navegador não seguro") e, achando
// que é Chrome, empurra a chave de acesso. Só nas páginas do Google, as sessões das lives se apresentam como Firefox
// (cabeçalho + navigator, sem as dicas de navegador do Chromium). O resto (Kick, Twitch, jogo) continua igual.
const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
const ehGoogle = (url: string) => /^https:\/\/([a-z0-9-]+\.)*(google\.com|gstatic\.com|googleusercontent\.com)(\/|$)/i.test(url)
function liberarLoginDoGoogle() {
  const sessoes = ['persist:live-twitch', 'persist:live-kick'].map((p) => session.fromPartition(p))
  for (const s of sessoes)
    s.webRequest.onBeforeSendHeaders({ urls: ['https://*.google.com/*', 'https://*.gstatic.com/*', 'https://*.googleusercontent.com/*'] }, (d, cb) => {
      const h: Record<string, string> = { ...d.requestHeaders, 'User-Agent': UA_FIREFOX }
      for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k]
      cb({ requestHeaders: h })
    })
  // navigator.userAgent da aba também precisa dizer Firefox enquanto ela está no Google (e voltar depois).
  app.on('web-contents-created', (_e, wc) => {
    if (!sessoes.includes(wc.session)) return
    wc.on('did-start-navigation', (d: any) => {
      if (!d?.isMainFrame || d.isSameDocument) return
      const alvo = ehGoogle(d.url) ? UA_FIREFOX : userAgentDeChrome()
      if (wc.getUserAgent() !== alvo) wc.setUserAgent(alvo)
    })
  })
  // Firefox não tem navigator.userAgentData; o Google usa isso para saber que é Chromium. Este script roda antes
  // da página (só nas sessões das lives) e, só nas páginas do Google, esconde essa propriedade.
  const arq = join(app.getPath('userData'), 'google-como-firefox.js')
  writeFileSync(
    arq,
    `if (/(^|\\.)(google\\.com|gstatic\\.com)$/i.test(location.hostname)) {
  require('electron').webFrame.executeJavaScript("try { Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined, configurable: true }) } catch (e) {}")
}\n`,
  )
  for (const s of sessoes) s.registerPreloadScript({ type: 'frame', filePath: arq })
}

// Twitch e Google recusam login em navegador embutido que se identifica como Electron ("algo deu errado").
// As sessões das lives se apresentam como o Chrome que o Electron já é por dentro, sem os sufixos Electron/Vigia.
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
  // Lives sem os iframes de anúncio/rastreamento (cada um era um processo de ~145 MB).
  if (!process.env.VIGIA_SEM_ENXUGAR) enxugarSessoesDasLives(['persist:live-twitch', 'persist:live-kick', 'persist:verificador-kick'])
  powerSaveBlocker.start('prevent-app-suspension')
  sincronizarMonitores()
  registrarIpc()
  criarJanela()
  criarBandeja()
  laco()
  anotar(`Vigia aberto (pid ${process.pid})${process.argv.includes('--auto') ? ' pelo Windows, ao ligar o PC' : ''}.`)
  iniciarGuarda()
  modoJogo.iniciar()
  semearDoCatalogo(pastaLeitura())
  const refeito = reprocessarSeNecessario()
  if (refeito) anotar(`PvP: ${refeito.refeitas} partidas resumidas de novo com os lados corrigidos (${refeito.semReplay} sem replay; ${refeito.duvidosas} duvidosas).`)
  aplicarInicioComWindows(cfg.monitor.abrirComWindows)
  // O que o Windows fez com o PC: fica no diário para cruzar com quedas.
  for (const ev of ['suspend', 'resume', 'lock-screen', 'unlock-screen', 'on-ac', 'on-battery', 'shutdown'] as const)
    powerMonitor.on(ev as any, () => anotar(`Windows: ${ev}`))
  app.on('render-process-gone', (_e, wc, d) => anotar(`Página caiu (${d.reason}, código ${d.exitCode}): ${wc.getURL().slice(0, 80)}`))
  app.on('child-process-gone', (_e, d) => anotar(`Processo ${d.type}${d.name ? ' ' + d.name : ''} caiu (${d.reason}, código ${d.exitCode})`))
  janela?.on('unresponsive', () => anotar('AVISO a janela do Vigia parou de responder.'))
  janela?.on('responsive', () => anotar('A janela do Vigia voltou a responder.'))
  if (process.env.VIGIA_CAPTURA) void capturasDeTeste(process.env.VIGIA_CAPTURA)
})

// Só para desenvolvimento: VIGIA_CAPTURA=<pasta> abre cada aba e salva um print.
// Teste: hosts pedidos pelas páginas das lives (para ver o que é anúncio/rastreador).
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
  const { readFileSync, writeFileSync } = await import('node:fs')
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
  // VIGIA_SIMULAR_OFICIAIS=<arquivo .json>: injeta uma mensagem do jogo com a lista de streamers oficiais.
  // Um arquivo com uma lista injeta várias mensagens em sequência (ex.: partidas de PvP).
  if (process.env.VIGIA_SIMULAR_OFICIAIS && c0) {
    const ms = JSON.parse(readFileSync(process.env.VIGIA_SIMULAR_OFICIAIS, 'utf8'))
    // Passa pelo mesmo filtro das mensagens reais (a que o filtro barra, o Vigia nunca vê).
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
      // Simula o clique num link de dentro do jogo (lista "Twitch/Kick ao vivo").
      tratarPopup({ url: aba.slice(5) })
      await espera(2500)
      const img = await janela!.webContents.capturePage()
      writeFileSync(join(pasta, `link_${historico.length}.png`), img.toPNG())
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
    if (aba === 'kick-sondar') {
      // Lê, de dentro do player da Kick, o localStorage e a altura do vídeo (para achar a chave de qualidade).
      const r: unknown[] = []
      for (const w of webContents.getAllWebContents())
        if (/kick\.com/.test(w.getURL()))
          r.push({
            url: w.getURL(),
            dados: await w
              .executeJavaScript(`(() => { const ls = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = String(localStorage.getItem(k)).slice(0, 300) } const v = document.querySelector('video'); return { ls, h: v && v.videoHeight, botoes: Array.from(document.querySelectorAll('button')).map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()).filter(Boolean).slice(0, 40) } })()`)
              .catch((e) => String(e)),
          })
      writeFileSync(join(pasta, `kick_${historico.length}.json`), JSON.stringify(r, null, 1))
      historico.push({ apos: aba })
      continue
    }
    if (aba === 'google') {
      // Confere como a sessão da Kick se apresenta no Google (Firefox) e na Kick (Chrome). Não faz login.
      const w = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { partition: 'persist:live-kick' } })
      const ler = `JSON.stringify({ host: location.hostname, ua: navigator.userAgent.slice(-40), uaData: navigator.userAgentData ? navigator.userAgentData.brands.map((b) => b.brand).join('/') : null })`
      for (const u of ['https://accounts.google.com/signin', 'https://kick.com/']) {
        await w.loadURL(u).catch(() => { })
        await espera(3000)
        historico.push({ apos: 'google', pagina: await w.webContents.executeJavaScript(ler).catch((e) => String(e)) })
        if (u.includes('google')) writeFileSync(join(pasta, 'google.png'), (await w.webContents.capturePage()).toPNG())
      }
      w.destroy()
      continue
    }
    if (aba.startsWith('clicar=')) {
      // Clica num botão pelo texto (ex.: clicar=Importar do IdleDeck).
      await janela!.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(aba.slice(7))}))?.click()`)
      await espera(1500)
      historico.push({ apos: aba, lives: statusLives() })
      continue
    }
    if (aba === 'agente-teste') {
      // Alimenta o observatório com as amostras de VIGIA_AMOSTRAS (pasta leitura/mensagens) e roda as ferramentas.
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
    if (aba.startsWith('perguntar=')) {
      // Faz uma pergunta de verdade ao agente e guarda os eventos (texto, consultas, erro).
      const eventos: unknown[] = []
      const t0 = Date.now()
      await perguntar(aba.slice(10), (ev) => {
        eventos.push({ ms: Date.now() - t0, ...ev })
        enviar('agente', ev)
      })
      writeFileSync(join(pasta, 'agente-pergunta.json'), JSON.stringify({ ms: Date.now() - t0, conversa: conversaParaTela(), eventos: eventos.filter((e: any) => e.tipo !== 'texto') }, null, 1))
      continue
    }
    if (aba === 'fora' || aba === 'dentro') {
      // Simula você indo para outro programa (fora) ou voltando ao Vigia (dentro).
      enviar('janela-focada', aba === 'dentro')
      await espera(1000)
      continue
    }
    if (aba === 'memoria') {
      // Memória por processo, com o que roda em cada um (página principal ou iframe de outro site).
      const dono = new Map<number, string[]>()
      for (const w of webContents.getAllWebContents())
        for (const f of w.mainFrame.framesInSubtree) {
          const l = dono.get(f.osProcessId) ?? []
          const u = `${f === w.mainFrame ? '' : 'iframe '}${f.url.slice(0, 70)}`
          if (!l.includes(u)) l.push(u)
          dono.set(f.osProcessId, l)
        }
      const m = app.getAppMetrics().map((x) => ({ pid: x.pid, tipo: x.type, mb: Math.round((x.memory.workingSetSize ?? 0) / 1024), privMb: Math.round((x.memory.privateBytes ?? 0) / 1024), roda: dono.get(x.pid) }))
      const total = m.reduce((s, x) => s + x.mb, 0)
      historico.push({ apos: aba, processos: m.length, totalMb: total, privTotalMb: m.reduce((s, x) => s + x.privMb, 0), m, hosts: hostsVistos, bloqueados })
      continue
    }
    if (aba.startsWith('cpu')) {
      // cpuN: mede N s de CPU por processo (contas = webviews do tipo conta).
      const tipo = new Map(webContents.getAllWebContents().map((w) => [w.getOSProcessId(), w.getURL().startsWith('file:') ? 'conta' : w.getType()]))
      app.getAppMetrics()
      await espera(Number(aba.slice(3)) * 1000)
      const m = app.getAppMetrics().map((x) => ({ tipo: tipo.get(x.pid) ?? x.type, cpu: Math.round(x.cpu.percentCPUUsage * 10) / 10 }))
      historico.push({ apos: aba, cpu: m })
      continue
    }
    if (aba.startsWith('tamanho=')) {
      // tamanho=LxA: redimensiona a janela (testar telas pequenas).
      const [w, h] = aba.slice(8).split('x').map(Number)
      janela!.setMinimumSize(320, 240)
      janela!.setSize(w, h)
      sufixo = `_${w}x${h}`
      await espera(800)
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
    const img = await janela!.webContents.capturePage()
    writeFileSync(join(pasta, `${aba.replace(/[^a-z0-9]+/gi, '_')}${sufixo}.png`), img.toPNG())
    historico.push({ apos: aba, lives: statusLives() })
  }
  writeFileSync(join(pasta, 'status.json'), JSON.stringify(historico, null, 1))
  saindo = true
  app.quit()
}

app.on('before-quit', () => {
  anotar('Saindo pelo Sair (o guarda não reabre).')
  bater(true) // o guarda vê "saiu" e não reabre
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
