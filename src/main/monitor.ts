import { app, net, session, shell, type WebContents } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config, Conta, Plataforma, EstadoConta, EstadoLive, EstadoVoto, Evento, Live, StatusConta, StatusLive } from '@shared/types'
import { amostrador } from './amostras'
import { TIPOS_LIDOS } from './leitor'
import { TIPOS_DO_OBSERVATORIO, estadoComTrocaDePokemon } from './observatorio'
import { TIPOS_DO_PVP } from './pvp'
import { statDoDia } from './store'
import { canalDoLink } from '@shared/lives'

/** Quais mensagens do jogo são decodificadas e repassadas ao Vigia (o resto só vai para o catálogo). */
export const deveRepassar = (t: string, dados: string) =>
  TIPOS_LIDOS.has(t) || TIPOS_DO_OBSERVATORIO.has(t) || TIPOS_DO_PVP.has(t) || estadoComTrocaDePokemon(t, dados) || dados.includes('"oficiais"')

// Script leve injetado só no domínio pokeidle.io antes da página carregar: guarda referência ao WebSocket
// aberto pelo jogo para permitir consultas somente-leitura (como market.historicoGlobal na Calculadora).
const HOOK_WS_CODE = `(() => {
  if (window.__vigiaWsHooked) return;
  window.__vigiaWsHooked = true;
  const OrigWS = window.WebSocket;
  window.__vigiaWsList = [];
  function WrappedWS(url, protocols) {
    const ws = protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
    try {
      window.__vigiaWsList.push(ws);
      ws.addEventListener('close', () => {
        window.__vigiaWsList = window.__vigiaWsList.filter((x) => x !== ws);
      });
    } catch {}
    return ws;
  }
  WrappedWS.prototype = OrigWS.prototype;
  try { Object.setPrototypeOf(WrappedWS, OrigWS); } catch {}
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) WrappedWS[k] = OrigWS[k];
  window.WebSocket = WrappedWS;
})()`

const particoesComHookWs = new Set<string>()
let arqHookWs: string | null = null

/** Registra o preload que mantém a referência do WebSocket do jogo na partição da conta. */
export function registrarHookWsConta(contaId: string) {
  const particao = `persist:conta-${contaId}`
  if (particoesComHookWs.has(particao)) return
  particoesComHookWs.add(particao)
  try {
    if (!arqHookWs) {
      arqHookWs = join(app.getPath('userData'), 'vigia-ws-hook.js')
      writeFileSync(
        arqHookWs,
        `if (/(^|\\.)pokeidle\\.io$/i.test(location.hostname)) {\n  require('electron').webFrame.executeJavaScript(${JSON.stringify(HOOK_WS_CODE)})\n}\n`,
      )
    }
    session.fromPartition(particao).registerPreloadScript({ type: 'frame', filePath: arqHookWs })
  } catch {
    /* fallback via CDP Page.addScriptToEvaluateOnNewDocument no anexar() */
  }
}

// Pop-ups: login (Discord/Google/Twitch/Kick) abre numa janela que usa a MESMA sessão da aba;
// qualquer outro link https vai para o navegador padrão; o resto é bloqueado.
const LOGIN = /^https:\/\/([a-z0-9-]+\.)*(discord\.com|google\.com|twitch\.tv|kick\.com|pokeidle\.io)(\/|$)/i
// Link de canal clicado DENTRO do jogo (lista "Twitch/Kick ao vivo"): abre na tela de Lives do Vigia.
export const linksDeLive: { abrir: ((p: Plataforma, canal: string) => void) | null } = { abrir: null }

export function tratarPopup({ url }: { url: string }, doJogo = true): Electron.WindowOpenHandlerResponse {
  const canal = doJogo ? canalDoLink(url) : null
  if (canal && linksDeLive.abrir) {
    linksDeLive.abrir(canal.plataforma, canal.canal)
    return { action: 'deny' }
  }
  if (LOGIN.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 760, autoHideMenuBar: true } }
  if (/^https:\/\//i.test(url)) void shell.openExternal(url)
  return { action: 'deny' }
}

// Mensagens que chegam mesmo com a simulação do jogo parada (vêm só do gateway: chat, anúncios globais,
// pong). Mesma lista que o cliente do jogo usa no próprio vigia (shared/vigia-do-sim.mjs).
const SO_DO_GATEWAY = new Set([
  'chat', 'chat.historico', 'chat.del', 'chat.fixadas', 'chat.fixada', 'chat.interrompido', 'chat.aviso',
  'shiny.captura', 'lendario.captura', 'drop.raro', 'pong', 'sessao.renovada',
])
// Painel do Vote & Ganhe: o jogo pede sozinho ao entrar na conta; o Vigia só lê a resposta.
const URL_PAINEL_VOTO = /^https:\/\/([a-z0-9-]+\.)?pokeidle\.io\/idlehub\/me(\?|$)/i

const tipoDaMensagem = (dados: string) => /"t"\s*:\s*"([^"]{1,60})"/.exec(dados.slice(0, 300))?.[1]

const ESPERAS_S = [15, 30, 60, 120, 300]

export interface Ganchos {
  cfg: () => Config
  evento: (e: Omit<Evento, 'em'>) => void
  alerta: (titulo: string, texto: string, chave: string) => void
  mensagem: (conta: Conta, msg: unknown) => void
}

// Uma medição por ciclo, para todos. O Chromium mede a CPU "desde a última consulta": quando cada conta/live
// consultava por conta própria no mesmo instante, todas depois da primeira viam ~0%.
let ultimasMetricas = new Map<number, Electron.ProcessMetric>()
export function medirProcessos(): Electron.ProcessMetric[] {
  const m = app.getAppMetrics()
  ultimasMetricas = new Map(m.map((x) => [x.pid, x]))
  return m
}
export const ultimaMedicao = () => [...ultimasMetricas.values()]

function metricas(wc: WebContents | null) {
  if (!wc || wc.isDestroyed()) return {}
  const m = ultimasMetricas.get(wc.getOSProcessId())
  if (!m) return {}
  return { memoriaMB: Math.round((m.memory.workingSetSize ?? 0) / 1024), cpu: Math.round(m.cpu.percentCPUUsage * 10) / 10 }
}

export class MonitorConta {
  wc: WebContents | null = null
  estado: EstadoConta = 'carregando'
  motivo?: string
  private sockets = new Map<string, string>() // requestId -> url
  private ultimoFrameEm = 0
  private frames = 0
  private bytes = 0
  private okDesde = 0
  private tentativas = 0
  private recarregaEm = 0
  private timerRecarga?: NodeJS.Timeout
  private recarregadoPeloVigia = false
  private semSocketDesde = 0
  private navegouEm = Date.now()
  private jaFuncionou = false
  private httpPendentes = new Map<string, string>()
  private votoPendentes = new Set<string>()
  private voto?: EstadoVoto
  private urlVoto?: string

  constructor(
    public conta: Conta,
    private g: Ganchos,
  ) {
    // Só para teste da tela (VIGIA_SIMULAR_VOTO=1): metade das contas com voto disponível, metade esperando.
    if (process.env.VIGIA_SIMULAR_VOTO) {
      const pronta = /[13]$/.test(conta.nome)
      this.voto = { ativo: true, disponivelEm: Date.now() + (pronta ? 0 : 5.5 * 3600_000), votos: 7, votosPorDiamante: 2, faltamParaDiamante: pronta ? 1 : 2, lidoEm: Date.now() }
    }
  }

  anexar(wc: WebContents) {
    if (this.wc === wc) return
    this.desanexar()
    this.wc = wc
    wc.setBackgroundThrottling(false)
    wc.setAudioMuted(true)

    this.semSocketDesde = Date.now()
    wc.on('did-start-navigation', (d: any) => {
      if (!d?.isMainFrame || d?.isSameDocument) return
      this.mudar('carregando')
      this.navegouEm = Date.now()
      this.sockets.clear()
      this.semSocketDesde = Date.now()
    })
    wc.on('did-fail-load', (_e, codigo, descricao, url, principal) => {
      if (!principal || codigo === -3) return // -3 = navegação abortada (normal)
      this.cair('caiu', `Falha ao carregar (${descricao})`, url)
    })
    wc.on('render-process-gone', (_e, d) => this.cair('caiu', `Aba fechou sozinha (${d.reason})`))
    wc.on('unresponsive', () => this.cair('travada', 'A página parou de responder'))
    wc.on('destroyed', () => {
      if (this.wc === wc) this.wc = null
    })
    wc.setWindowOpenHandler(tratarPopup)
    wc.on('will-navigate', (e) => {
      const canal = canalDoLink(e.url)
      if (canal && linksDeLive.abrir) {
        e.preventDefault()
        linksDeLive.abrir(canal.plataforma, canal.canal)
      }
    })

    try {
      wc.debugger.attach('1.3')
    } catch (e) {
      this.g.evento({ contaId: this.conta.id, nivel: 'erro', texto: `Não consegui observar a rede: ${(e as Error).message}` })
      return
    }
    wc.debugger.on('message', (_e, metodo, p) => this.aoCdp(metodo, p))
    wc.debugger.on('detach', () => {
      // Se alguém abrir as DevTools o depurador solta; tenta anexar de novo depois.
      setTimeout(() => {
        if (this.wc === wc && !wc.isDestroyed() && !wc.debugger.isAttached()) {
          try {
            wc.debugger.attach('1.3')
            void wc.debugger.sendCommand('Network.enable', { maxPostDataSize: 0 })
            void wc.debugger.sendCommand('Page.enable').catch(() => { })
            void wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: HOOK_WS_CODE }).catch(() => { })
          } catch {
            /* tenta na próxima navegação */
          }
        }
      }, 5000)
    })
    void wc.debugger.sendCommand('Network.enable', { maxPostDataSize: 0 })
    void wc.debugger.sendCommand('Page.enable').catch(() => { })
    void wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: HOOK_WS_CODE }).catch(() => { })
  }

  desanexar() {
    if (this.wc && !this.wc.isDestroyed()) {
      try {
        this.wc.debugger.detach()
      } catch {
        /* já solto */
      }
    }
    this.wc = null
  }

  atualizarConta(c: Conta) {
    this.conta = c
  }

  /** Envia um pacote JSON somente-leitura (ex.: market.historicoGlobal) pelo WebSocket já aberto da conta. */
  async enviarWs(payload: Record<string, unknown>): Promise<boolean> {
    const wc = this.wc
    if (!wc || wc.isDestroyed()) return false
    const msg = JSON.stringify(payload)
    try {
      const ok = await wc.executeJavaScript(
        `(() => {
          const list = Array.isArray(window.__vigiaWsList) ? window.__vigiaWsList : [];
          const ws = list.find((s) => s && s.readyState === 1 && /pokeidle/i.test(String(s.url || ''))) || list.find((s) => s && s.readyState === 1);
          if (!ws) return false;
          ws.send(${JSON.stringify(msg)});
          return true;
        })()`,
        false,
      )
      return ok === true
    } catch {
      return false
    }
  }

  // ------------------------------------------------------------------ rede (CDP)

  private aoCdp(metodo: string, p: any) {
    switch (metodo) {
      case 'Network.webSocketCreated':
        this.sockets.set(p.requestId, p.url)
        this.semSocketDesde = 0
        break
      case 'Network.webSocketClosed':
        this.sockets.delete(p.requestId)
        if (this.sockets.size === 0) this.semSocketDesde = Date.now()
        break
      case 'Network.webSocketFrameReceived': {
        const r = p.response ?? {}
        const dados: string = r.payloadData ?? ''
        this.frames++
        this.bytes += dados.length
        const t = r.opcode === 1 ? tipoDaMensagem(dados) : undefined
        // Só mensagens da simulação contam como "jogo vivo" (pong e chat chegam mesmo com o jogo travado).
        if (!t || !SO_DO_GATEWAY.has(t)) {
          this.ultimoFrameEm = Date.now()
          if (this.estado !== 'ok') this.marcarOk()
        }
        if (t) {
          amostrador.registrar(t, dados, this.conta.nome)
          if (deveRepassar(t, dados)) {
            try {
              this.g.mensagem(this.conta, JSON.parse(dados))
            } catch {
              /* mensagem cortada ou inválida */
            }
          }
        }
        break
      }
      case 'Network.responseReceived': {
        const u: string = p.response?.url ?? ''
        if (amostrador.querCliente(u)) this.httpPendentes.set(p.requestId, u)
        else if (URL_PAINEL_VOTO.test(u) && p.response?.status === 200) this.votoPendentes.add(p.requestId)
        break
      }
      case 'Network.loadingFinished': {
        if (this.votoPendentes.delete(p.requestId)) {
          void this.lerPainelVoto(p.requestId)
          break
        }
        const u = this.httpPendentes.get(p.requestId)
        if (!u) break
        this.httpPendentes.delete(p.requestId)
        void this.salvarCliente(p.requestId, u)
        break
      }
      case 'Network.loadingFailed':
        this.httpPendentes.delete(p.requestId)
        this.votoPendentes.delete(p.requestId)
        break
    }
  }

  private async lerPainelVoto(requestId: string) {
    const wc = this.wc
    if (!wc || wc.isDestroyed()) return
    try {
      const r: any = await wc.debugger.sendCommand('Network.getResponseBody', { requestId })
      const d = JSON.parse(r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body)
      if (!d || typeof d !== 'object') return
      const url = typeof d.url === 'string' && /^https:\/\//i.test(d.url) ? d.url : undefined
      const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : undefined)
      const porDiamante = n(d.votosPorDiamante)
      const noPar = n(d.noPar)
      if (url) this.urlVoto = url
      this.voto = {
        ativo: d.ativo === true && !!this.urlVoto,
        disponivelEm: Date.now() + Math.max(0, n(d.esperaMs) ?? 0),
        votos: n(d.votos),
        votosPorDiamante: porDiamante,
        faltamParaDiamante: porDiamante != null && noPar != null ? Math.max(0, porDiamante - noPar) : undefined,
        lidoEm: Date.now(),
      }
    } catch {
      /* resposta já descartada ou formato novo */
    }
  }

  /** Link da página de voto (com o nick) que o jogo indicou; quem vota é você (o Vigia não clica em nada). */
  urlParaVotar(): string | null {
    if (!this.urlVoto) return null
    if (this.voto) this.voto = { ...this.voto, abertoEm: Date.now() }
    return this.urlVoto
  }

  private async salvarCliente(requestId: string, url: string) {
    const wc = this.wc
    if (!wc || wc.isDestroyed()) return
    try {
      const r: any = await wc.debugger.sendCommand('Network.getResponseBody', { requestId })
      const corpo = r.base64Encoded ? Buffer.from(r.body, 'base64') : Buffer.from(r.body, 'utf8')
      const nova = amostrador.salvarCliente(url, corpo)
      if (nova) this.g.evento({ nivel: 'info', texto: `O jogo foi atualizado (cliente ${nova}). Os leitores do Vigia continuam; se algo parar de funcionar, me avise.` })
    } catch {
      /* resposta já descartada pelo navegador */
    }
  }

  // ------------------------------------------------------------------ print (modo desempenho)

  async capturar(): Promise<string | null> {
    const wc = this.wc
    if (!wc || wc.isDestroyed()) return null
    try {
      const img = await Promise.race([wc.capturePage(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('prazo')), 4000))])
      if (img.isEmpty()) return null
      const tam = img.getSize()
      const menor = tam.width > 900 ? img.resize({ width: 900, quality: 'good' }) : img
      return 'data:image/jpeg;base64,' + menor.toJPEG(72).toString('base64')
    } catch {
      return null
    }
  }

  // ------------------------------------------------------------------ estado e recuperação

  private mudar(e: EstadoConta, motivo?: string) {
    this.estado = e
    this.motivo = motivo
  }

  private marcarOk() {
    const estavaRecuperando = this.recarregadoPeloVigia
    this.jaFuncionou = true
    this.mudar('ok')
    this.okDesde = Date.now()
    clearTimeout(this.timerRecarga)
    this.recarregaEm = 0
    if (estavaRecuperando) {
      this.recarregadoPeloVigia = false
      statDoDia(this.conta.id).recuperadasSozinho++
      this.g.evento({ contaId: this.conta.id, nivel: 'info', texto: 'Voltou a funcionar sozinha.' })
    }
  }

  private cair(e: EstadoConta, motivo: string, detalhe?: string) {
    const jaEstavaCaida = this.estado === 'caiu' || this.estado === 'travada' || this.estado === 'sem-conexao'
    this.mudar(e, motivo)
    if (!jaEstavaCaida) {
      statDoDia(this.conta.id).quedas++
      this.g.evento({ contaId: this.conta.id, nivel: 'aviso', texto: motivo + (detalhe ? ` — ${detalhe}` : '') })
      this.g.alerta(`${this.conta.nome}: ${motivo}`, this.g.cfg().monitor.recarregarSozinho ? 'Vou tentar recarregar sozinho.' : 'Recarga automática desligada.', `queda-${this.conta.id}`)
    }
    if (this.g.cfg().monitor.recarregarSozinho) this.agendarRecarga()
  }

  private agendarRecarga() {
    if (this.timerRecarga && this.recarregaEm > Date.now()) return
    const espera = ESPERAS_S[Math.min(this.tentativas, ESPERAS_S.length - 1)] * 1000
    this.tentativas++
    this.recarregaEm = Date.now() + espera
    clearTimeout(this.timerRecarga)
    this.timerRecarga = setTimeout(() => {
      this.recarregaEm = 0
      if (!net.isOnline()) {
        this.mudar('offline', 'Sem internet — espero voltar.')
        return
      }
      this.recarregar(true)
    }, espera)
  }

  recarregar(automatico = false) {
    const wc = this.wc
    if (!wc || wc.isDestroyed()) return
    this.recarregadoPeloVigia = automatico
    this.sockets.clear()
    this.semSocketDesde = Date.now()
    if (!automatico) this.tentativas = 0
    wc.reloadIgnoringCache()
  }

  // Chamado a cada 5 s pelo laço principal.
  tique(intervaloS: number) {
    const cfg = this.g.cfg()
    const agora = Date.now()
    if (!this.wc || this.wc.isDestroyed()) return

    if (!net.isOnline()) {
      if (this.estado !== 'offline') {
        this.mudar('offline', 'Sem internet')
        this.g.evento({ contaId: this.conta.id, nivel: 'aviso', texto: 'Internet caiu.' })
      }
      return
    }
    if (this.estado === 'offline') this.recarregar(true)

    if (this.estado === 'ok') {
      statDoDia(this.conta.id).segundosOnline += intervaloS
      if (agora - this.okDesde > 120_000) this.tentativas = 0
    }

    // Antes da primeira conexão bem-sucedida pode ser tela de login: não recarrega no meio do login.
    if (!this.jaFuncionou) {
      if (this.estado === 'carregando' && agora - this.navegouEm > 30_000) this.mudar('carregando', 'Aguardando login / primeira conexão')
      return
    }

    const limiteTravada = cfg.monitor.minutosSemDadosParaTravado * 60_000
    if (this.estado === 'ok' && this.sockets.size > 0 && this.ultimoFrameEm && agora - this.ultimoFrameEm > limiteTravada) {
      this.cair('travada', `Sem dados do jogo há ${cfg.monitor.minutosSemDadosParaTravado} min`)
    }
    if (this.sockets.size === 0 && this.semSocketDesde && agora - this.semSocketDesde > 60_000 && this.estado !== 'carregando') {
      this.cair('sem-conexao', 'Conexão com o jogo caiu')
      this.semSocketDesde = agora // não repete a cada tique
    }
    // Página carregada mas o jogo não conectou (ex.: tela de manutenção).
    if (this.estado === 'carregando' && agora - this.navegouEm > 120_000) {
      this.cair('sem-conexao', 'A página abriu mas o jogo não enviou dados')
      this.navegouEm = agora
    }
  }

  async vigiarTextos() {
    const textos = this.g.cfg().monitor.textosVigiados.map((t) => t.trim().toLowerCase()).filter(Boolean)
    const wc = this.wc
    if (!textos.length || !wc || wc.isDestroyed()) return
    try {
      const corpo: string = await wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 50000) : ""', false)
      const achado = textos.find((t) => corpo.toLowerCase().includes(t))
      if (achado) {
        this.g.evento({ contaId: this.conta.id, nivel: 'aviso', texto: `Apareceu "${achado}" na tela.` })
        this.g.alerta(`${this.conta.nome}: precisa de atenção`, `Apareceu "${achado}" na tela da conta.`, `texto-${this.conta.id}-${achado}`)
      }
    } catch {
      /* página ainda carregando */
    }
  }

  status(): StatusConta {
    return {
      id: this.conta.id,
      estado: this.wc ? this.estado : 'parada',
      motivo: this.motivo,
      proximaTentativaEm: this.recarregaEm || undefined,
      wsAbertos: this.sockets.size,
      ultimoFrameEm: this.ultimoFrameEm || undefined,
      framesRecebidos: this.frames,
      bytesRecebidos: this.bytes,
      voto: this.voto,
      ...metricas(this.wc),
    }
  }
}

// ==================================================================== LIVES

// Roda dentro da página da live (Twitch/Kick, nunca no jogo). Mantém o vídeo tocando e lê o estado.
// Medido em dez/2026: Twitch abre em 1080p por padrão; a chave "video-quality" do localStorage força 160p.
const SCRIPT_LIVE = (o: { aceitarAviso: boolean; resgatarBau: boolean }) => `(() => {
  const r = { tem: false, h: 0, pausado: true, t: 0, logado: null, pontos: null, bau: false, aviso: false, offline: false };
  const host = location.hostname;
  r.url = location.href; r.titulo = document.title.slice(0, 120);
  if (/twitch\\.tv$/.test(host)) {
    r.overlays = Array.from(document.querySelectorAll('[data-a-target^="player-overlay"], [data-a-target*="gate"], [data-a-target*="raid"]')).map((e) => e.getAttribute('data-a-target')).slice(0, 8);
    try {
      const q = localStorage.getItem('video-quality') || '';
      if (!q.includes('160p')) { localStorage.setItem('video-quality', JSON.stringify({ default: '160p30' })); r.trocouQualidade = true; }
    } catch (e) {}
    r.logado = !document.querySelector('[data-a-target="login-button"]');
    const aviso = document.querySelector('[data-a-target*="content-classification-gate"] button, [data-a-target="player-overlay-mature-accept"]');
    if (aviso) { r.aviso = true; if (${o.aceitarAviso}) aviso.click(); }
    const resumo = document.querySelector('[data-test-selector="community-points-summary"]');
    r.temResumoPontos = !!resumo;
    if (resumo && r.logado) {
      const txt = (resumo.textContent || '').match(/[\\d.,]+\\s*[kKmM]?/);
      if (txt) r.pontos = txt[0].trim();
      const bau = resumo.querySelector('button[aria-label*="ônus"], button[aria-label*="onus"], button[aria-label*="Bonus"], .claimable-bonus__icon');
      if (bau) { r.bau = true; if (${o.resgatarBau}) (bau.closest('button') || bau).click(); }
    }
    r.offline = !!document.querySelector('.channel-status-info--offline, [data-a-target="player-overlay-offline"]');
  } else if (/kick\\.com$/.test(host)) {
    r.logado = !Array.from(document.querySelectorAll('button')).some((b) => /^(entrar|log ?in)$/i.test((b.textContent || '').trim()));
  }
  const v = document.querySelector('video');
  if (v) {
    r.tem = true; r.h = v.videoHeight; r.pausado = v.paused; r.t = v.currentTime;
    if (v.paused && v.readyState >= 2) { v.muted = true; v.play().catch(() => {}); }
  }
  return r;
})()`

// Kick (dez/2026): o player (Amazon IVS) não guarda a qualidade em localStorage e abre em 480p–720p. Limitar a banda
// da página pelo DevTools não adianta (o vídeo é baixado num worker, fora do limite): ficou em 720p no teste.

// No quadro pequeno, Twitch/Kick mostram o layout de celular (chat por cima do vídeo) e avisos de cookies.
// Este CSS só muda a aparência: o vídeo ocupa o quadro inteiro por cima de tudo; a página continua lá embaixo.
const CSS_SO_VIDEO = `
  *:not(video) { transform: none !important; contain: none !important; will-change: auto !important; filter: none !important; backdrop-filter: none !important; }
  body * { visibility: hidden !important; }
  video { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
    max-width: none !important; max-height: none !important; z-index: 2147483646 !important;
    background: #000 !important; object-fit: contain !important; }
  html, body { overflow: hidden !important; background: #000 !important; }
`

export class MonitorLive {
  wc: WebContents | null = null
  private carregadaEm = 0
  private tentativas = 0
  private ultimoT = -1
  private paradoDesde = 0
  private bausVistos = 0
  private st: StatusLive

  constructor(
    public live: Live,
    private g: Ganchos,
  ) {
    this.st = { id: live.id, estado: 'carregando', bausResgatados: 0 }
  }

  anexar(wc: WebContents) {
    if (this.wc === wc) return
    this.wc = wc
    this.carregadaEm = Date.now()
    wc.setBackgroundThrottling(false)
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler((d) => tratarPopup(d, false))
    wc.on('did-start-navigation', (d: any) => {
      if (d?.isMainFrame && !d?.isSameDocument) this.st.estado = 'carregando'
    })
    wc.on('did-fail-load', (_e, codigo, _d, _u, principal) => {
      if (!principal || codigo === -3) return
      this.st.estado = 'erro'
      const espera = ESPERAS_S[Math.min(this.tentativas++, ESPERAS_S.length - 1)] * 1000
      setTimeout(() => !wc.isDestroyed() && wc.reload(), espera)
    })
    wc.on('did-finish-load', () => {
      this.tentativas = 0
    })
    wc.on('dom-ready', () => void wc.insertCSS(CSS_SO_VIDEO).catch(() => { }))
    void wc.insertCSS(CSS_SO_VIDEO).catch(() => { })
    wc.on('render-process-gone', () => setTimeout(() => !wc.isDestroyed() && wc.reload(), 10_000))
    wc.on('destroyed', () => {
      if (this.wc !== wc) return
      // Página fechada (canal saiu do ar): zera o estado para a próxima vez que abrir.
      this.wc = null
      this.ultimoT = -1
      this.paradoDesde = 0
      this.st = { id: this.live.id, estado: 'carregando', bausResgatados: this.st.bausResgatados, pontos: this.st.pontos, logado: this.st.logado }
    })
  }

  recarregar() {
    if (this.wc && !this.wc.isDestroyed()) this.wc.reload()
  }

  // A cada 15 s: mantém tocando e atualiza o estado.
  async verificar() {
    const wc = this.wc
    if (!wc || wc.isDestroyed()) return
    const op = this.g.cfg().livesOpcoes
    try {
      const r: any = await wc.executeJavaScript(SCRIPT_LIVE({ aceitarAviso: op.aceitarAvisoConteudo, resgatarBau: op.resgatarBau }), true)
      if (r.trocouQualidade) {
        wc.reload() // aplica a qualidade mínima
        return
      }
      const avancou = r.tem && r.t > this.ultimoT + 1
      this.ultimoT = r.t
      if (avancou) this.paradoDesde = 0
      else if (!this.paradoDesde) this.paradoDesde = Date.now()
      if (r.bau && op.resgatarBau) {
        this.bausVistos++
        this.st.bausResgatados = this.bausVistos
      }
      let estado: EstadoLive
      if (avancou) estado = 'tocando'
      else if (r.offline || (!r.tem && Date.now() - this.carregadaEm > 30_000)) estado = 'offline'
      else if (r.tem) estado = 'pausada'
      else estado = 'carregando'
      if (r.logado === false && estado !== 'tocando') estado = 'precisa-login'
      this.st = {
        ...this.st,
        estado,
        qualidade: r.h || undefined,
        pontos: r.pontos ?? this.st.pontos,
        logado: r.logado ?? undefined,
        url: r.url,
        diag: { titulo: r.titulo, overlays: r.overlays, temResumoPontos: r.temResumoPontos, aviso: r.aviso, bau: r.bau, pausado: r.pausado, offline: r.offline },
      }
      // Vídeo parado há 2 min apesar dos play(): recarrega a página.
      if (r.tem && !avancou && this.paradoDesde && Date.now() - this.paradoDesde > 120_000) {
        this.paradoDesde = 0
        wc.reload()
      }
    } catch {
      /* página carregando */
    }
  }

  tique() {
    const horas = this.g.cfg().livesOpcoes.recarregarHoras
    if (this.wc && !this.wc.isDestroyed() && horas > 0 && Date.now() - this.carregadaEm > horas * 3_600_000) {
      this.carregadaEm = Date.now()
      this.wc.reload() // evita o player da live acumular memória
    }
  }

  status(): StatusLive {
    return { ...this.st, ...metricas(this.wc) }
  }
}
