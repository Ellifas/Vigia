import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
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

export const estadoAtualizacao: { versao: string; nova?: string; fase: 'desligado' | 'procurando' | 'em-dia' | 'baixando' | 'pronta' | 'erro'; erro?: string } = {
  versao: app.getVersion(),
  fase: 'desligado',
}

let ganchos: GanchosAtualizacao | null = null
let instalarEm = 0

export function iniciarAtualizador(g: GanchosAtualizacao) {
  if (!app.isPackaged || process.env.VIGIA_DADOS || process.env.VIGIA_CAPTURA) return
  ganchos = g
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true // fechou pelo "Sair" com uma versão baixada: instala na saída
  autoUpdater.logger = { info: () => {}, warn: (m: unknown) => anotar(`[atualização] ${m}`), error: (m: unknown) => anotar(`[atualização] erro: ${m}`), debug: () => {} } as any
  const fase = (f: typeof estadoAtualizacao.fase, extra: Partial<typeof estadoAtualizacao> = {}) => {
    Object.assign(estadoAtualizacao, { fase: f, ...extra })
    g.mudou()
  }
  autoUpdater.on('checking-for-update', () => fase('procurando'))
  autoUpdater.on('update-not-available', () => fase('em-dia'))
  autoUpdater.on('update-available', (i) => {
    anotar(`Atualização: versão ${i.version} encontrada, baixando.`)
    fase('baixando', { nova: i.version })
  })
  autoUpdater.on('error', (e) => fase('erro', { erro: String(e?.message ?? e).slice(0, 200) }))
  autoUpdater.on('update-downloaded', (i) => {
    anotar(`Atualização: versão ${i.version} baixada. Reinicia para instalar em ${ESPERA_ANTES_DE_INSTALAR_MS / 60_000} min.`)
    fase('pronta', { nova: i.version })
    g.avisar(`Vigia ${i.version} pronto para instalar`, `O Vigia reinicia sozinho em ${ESPERA_ANTES_DE_INSTALAR_MS / 60_000} min para atualizar (as contas voltam em seguida).`)
    instalarEm = Date.now() + ESPERA_ANTES_DE_INSTALAR_MS
  })
  // Instala quando der a hora e você não estiver jogando.
  setInterval(() => {
    if (instalarEm && Date.now() >= instalarEm && !g.jogando()) instalarAgora()
  }, 15_000)
  const checar = () => void autoUpdater.checkForUpdates().catch((e) => anotar(`[atualização] ${e}`))
  setTimeout(checar, 30_000) // depois que as contas já abriram
  setInterval(checar, CHECAR_A_CADA_MS)
}

/** Procurar agora (menu da bandeja). */
export function procurarAtualizacao() {
  if (!ganchos) return
  void autoUpdater.checkForUpdates().catch((e) => anotar(`[atualização] ${e}`))
}

export function instalarAgora() {
  if (estadoAtualizacao.fase !== 'pronta') return
  instalarEm = 0
  anotar(`Atualização: reiniciando para instalar a ${estadoAtualizacao.nova}.`)
  // isSilent: instala sem telas; isForceRunAfter: abre o Vigia de novo. O "before-quit" avisa o guarda que foi de propósito.
  autoUpdater.quitAndInstall(true, true)
}
