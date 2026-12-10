import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { autoUpdater } from 'electron-updater'
import type { EstadoAtualizacao } from '@shared/types'
import { anotar } from './diario'

// Atualização sozinha (só no Vigia instalado pelo .exe; rodando pelo código, quem atualiza é o git pull).
// Procura versão nova nas Releases do GitHub ao abrir e a cada 4 h, baixa em segundo plano e, depois de avisar,
// reinicia sozinho para instalar (as contas voltam em ~30 s). Com o modo jogo ligado, espera você sair do jogo.

const CHECAR_A_CADA_MS = 4 * 3_600_000
const ESPERA_ANTES_DE_INSTALAR_MS = 2 * 60_000

export interface GanchosAtualizacao {
  avisar: (titulo: string, texto: string) => void
  jogando: () => boolean
  mudou: () => void // para a bandeja/tela mostrarem o estado
}

// Instalado, app.getVersion() é a do package.json; rodando pelo código pode vir a do Electron, então lê o package.json.
function versaoDoVigia(): string {
  if (app.isPackaged) return app.getVersion()
  for (const p of [app.getAppPath(), join(app.getAppPath(), '..'), join(app.getAppPath(), '..', '..'), process.cwd()]) {
    try {
      const f = join(p, 'package.json')
      if (existsSync(f)) {
        const j = JSON.parse(readFileSync(f, 'utf8'))
        if (j.name === 'vigia' || j.productName === 'Vigia') return j.version
      }
    } catch {
      /* tenta o próximo */
    }
  }
  return app.getVersion()
}

export const estadoAtualizacao: EstadoAtualizacao = {
  versao: versaoDoVigia(),
  fase: app.isPackaged ? 'desligado' : 'codigo',
}

// Teste da tela (só com VIGIA_CAPTURA): VIGIA_SIMULAR_ATUALIZACAO=baixando|pronta|em-dia|erro
const simular = process.env.VIGIA_CAPTURA && process.env.VIGIA_SIMULAR_ATUALIZACAO
if (simular) Object.assign(estadoAtualizacao, { fase: simular, nova: '0.2.0', progresso: 42, checadoEm: Date.now(), instalaEm: Date.now() + 120_000, erro: 'HttpError: 404' })

let ganchos: GanchosAtualizacao | null = null

export function iniciarAtualizador(g: GanchosAtualizacao) {
  if (!app.isPackaged || process.env.VIGIA_DADOS || process.env.VIGIA_CAPTURA) return
  ganchos = g
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true // fechou pelo "Sair" com uma versão baixada: instala na saída
  autoUpdater.logger = { info: () => {}, warn: (m: unknown) => anotar(`[atualização] ${m}`), error: (m: unknown) => anotar(`[atualização] erro: ${m}`), debug: () => {} } as any
  const fase = (f: EstadoAtualizacao['fase'], extra: Partial<EstadoAtualizacao> = {}) => {
    Object.assign(estadoAtualizacao, { fase: f, erro: undefined, ...extra })
    g.mudou()
  }
  autoUpdater.on('checking-for-update', () => fase('procurando'))
  autoUpdater.on('update-not-available', () => fase('em-dia', { checadoEm: Date.now() }))
  autoUpdater.on('update-available', (i) => {
    anotar(`Atualização: versão ${i.version} encontrada, baixando.`)
    fase('baixando', { nova: i.version, progresso: 0, checadoEm: Date.now() })
  })
  let ultimoPct = -1
  autoUpdater.on('download-progress', (p) => {
    const pct = Math.floor(p.percent)
    if (pct === ultimoPct) return
    ultimoPct = pct
    fase('baixando', { progresso: pct })
  })
  autoUpdater.on('error', (e) => fase('erro', { erro: String(e?.message ?? e).slice(0, 200), checadoEm: Date.now() }))
  autoUpdater.on('update-downloaded', (i) => {
    anotar(`Atualização: versão ${i.version} baixada. Reinicia para instalar em ${ESPERA_ANTES_DE_INSTALAR_MS / 60_000} min.`)
    fase('pronta', { nova: i.version, progresso: 100, instalaEm: Date.now() + ESPERA_ANTES_DE_INSTALAR_MS })
    g.avisar(`Vigia ${i.version} pronto para instalar`, `O Vigia reinicia sozinho em ${ESPERA_ANTES_DE_INSTALAR_MS / 60_000} min para atualizar (as contas voltam em seguida).`)
  })
  // Instala quando der a hora e você não estiver jogando.
  setInterval(() => {
    const em = estadoAtualizacao.instalaEm
    if (estadoAtualizacao.fase === 'pronta' && em && Date.now() >= em && !g.jogando()) instalarAgora()
  }, 15_000)
  const checar = () => void autoUpdater.checkForUpdates().catch((e) => anotar(`[atualização] ${e}`))
  setTimeout(checar, 30_000) // depois que as contas já abriram
  setInterval(checar, CHECAR_A_CADA_MS)
}

/** Procurar agora (bandeja ou Ajustes). */
export function procurarAtualizacao() {
  if (!ganchos || estadoAtualizacao.fase === 'baixando' || estadoAtualizacao.fase === 'pronta') return
  void autoUpdater.checkForUpdates().catch((e) => anotar(`[atualização] ${e}`))
}

export function instalarAgora() {
  if (estadoAtualizacao.fase !== 'pronta') return
  anotar(`Atualização: reiniciando para instalar a ${estadoAtualizacao.nova}.`)
  // isSilent: instala sem telas; isForceRunAfter: abre o Vigia de novo. O "before-quit" avisa o guarda que foi de propósito.
  autoUpdater.quitAndInstall(true, true)
}
