import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { pastaDados } from './store'

// Diário em disco (vigia-log.txt): o que aconteceu com o Vigia e com o Windows (tela bloqueada, travamentos, quedas
// de processo, erros). Sem ele, um "parou de madrugada" não deixa rastro nenhum.

const arq = () => join(pastaDados(), 'vigia-log.txt')
const MAX = 2 * 1024 * 1024

export function anotar(texto: string) {
  try {
    const a = arq()
    if (existsSync(a) && statSync(a).size > MAX) renameSync(a, a.replace(/\.txt$/, '.antigo.txt'))
    const quando = new Date().toLocaleString('pt-BR', { hour12: false })
    appendFileSync(a, `${quando}  ${texto}\n`)
  } catch {
    /* disco cheio etc.: não derruba nada */
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Batimento + guarda. O Vigia grava "estou vivo" a cada 15 s. Um processo separado e pequeno (o guarda) confere a
// cada 30 s: se o Vigia fechou sem você mandar, ou parou de responder por 3 min, ele o encerra e abre de novo.
// Saindo pelo "Sair" da bandeja, o batimento diz "saiu" e o guarda só vai embora.

const arqBatimento = () => join(pastaDados(), 'batimento.json')

export function bater(saiu = false) {
  try {
    writeFileSync(arqBatimento(), JSON.stringify({ pid: process.pid, em: Date.now(), saiu }))
  } catch {
    /* ignora */
  }
}

const GUARDA = String.raw`
const { readFileSync, appendFileSync } = require('node:fs')
const { spawn, execFileSync } = require('node:child_process')
const [pid, batimento, log, cmd, argsJson, cwd] = process.argv.slice(2)
const alvo = Number(pid)
const PASSO = 30000, PARADO = 3 * 60000
const anotar = (t) => { try { appendFileSync(log, new Date().toLocaleString('pt-BR', { hour12: false }) + '  [guarda] ' + t + '\n') } catch {} }
const ler = () => { try { return JSON.parse(readFileSync(batimento, 'utf8')) } catch { return null } }
const vivo = () => { try { process.kill(alvo, 0); return true } catch { return false } }
function reabrir(motivo) {
  anotar(motivo + ' Abrindo o Vigia de novo.')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  try { spawn(cmd, JSON.parse(argsJson), { cwd, env, detached: true, stdio: 'ignore', windowsHide: false }).unref() } catch (e) { anotar('Falhou ao reabrir: ' + e) }
  process.exit(0)
}
let ultimo = Date.now()
setInterval(() => {
  const agora = Date.now()
  const dormiu = agora - ultimo > PASSO * 3 // o PC (e o guarda junto) ficou suspenso: não conta como travamento
  ultimo = agora
  const b = ler()
  if (!b || b.pid !== alvo) process.exit(0) // outro Vigia assumiu (ele tem o próprio guarda)
  if (b.saiu) process.exit(0) // você saiu pelo "Sair"
  if (!vivo()) {
    setTimeout(() => { const b2 = ler(); if (b2 && b2.pid === alvo && !b2.saiu) reabrir('O Vigia fechou sozinho (sem o "Sair").'); else process.exit(0) }, 5000)
    return
  }
  if (dormiu) return
  if (agora - b.em > PARADO) {
    anotar('O Vigia não responde há ' + Math.round((agora - b.em) / 60000) + ' min (travado). Encerrando o processo travado.')
    try { execFileSync('taskkill', ['/PID', String(alvo), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }) } catch {}
    setTimeout(() => reabrir('Processo travado encerrado.'), 5000)
  }
}, PASSO)
`

export function iniciarGuarda() {
  if ((process.env.VIGIA_CAPTURA && !process.env.VIGIA_TESTAR_GUARDA) || process.platform !== 'win32') return
  try {
    bater()
    const script = join(pastaDados(), 'guarda.cjs')
    writeFileSync(script, GUARDA)
    const filho = spawn(
      process.execPath,
      [script, String(process.pid), arqBatimento(), arq(), process.execPath, JSON.stringify(process.argv.slice(1)), process.cwd()],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, stdio: 'ignore', windowsHide: true },
    )
    filho.unref()
    anotar(`Guarda ligado (pid ${filho.pid}).`)
  } catch (e) {
    anotar(`Não consegui ligar o guarda: ${e}`)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Abrir com o Windows: depois de um reinício (tela azul, Windows Update, queda de luz) o Vigia volta sozinho.
// Abre direto a última versão compilada (não recompila), com "--auto" para o diário saber que foi o Windows.
// Grava direto na chave Run do usuário (HKCU, sem precisar de administrador), com o caminho entre aspas.
const CHAVE_RUN = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const NOME_RUN = 'Vigia'

export function comandoDeInicio() {
  return `"${process.execPath}" "${app.getAppPath()}" --auto`
}

function lerRun(): string | null {
  try {
    const saida = execFileSync('reg', ['query', CHAVE_RUN, '/v', NOME_RUN], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const m = saida.match(/REG_SZ\s+(.+)/)
    return m ? m[1].trim() : null
  } catch {
    return null // não existe
  }
}

export function aplicarInicioComWindows(ligado: boolean) {
  // Nunca nos testes: não pode deixar um Vigia de teste registrado para abrir com o Windows.
  if (process.env.VIGIA_DADOS || process.env.VIGIA_CAPTURA || process.platform !== 'win32') return
  try {
    const atual = lerRun()
    const cmd = comandoDeInicio()
    if (ligado && atual !== cmd) {
      execFileSync('reg', ['add', CHAVE_RUN, '/v', NOME_RUN, '/t', 'REG_SZ', '/d', cmd, '/f'], { windowsHide: true, stdio: 'ignore' })
      anotar(`Abrir com o Windows: ligado (${cmd}).`)
    } else if (!ligado && atual !== null) {
      execFileSync('reg', ['delete', CHAVE_RUN, '/v', NOME_RUN, '/f'], { windowsHide: true, stdio: 'ignore' })
      anotar('Abrir com o Windows: desligado.')
    }
  } catch (e) {
    anotar(`Não consegui mudar o "abrir com o Windows": ${e}`)
  }
}
