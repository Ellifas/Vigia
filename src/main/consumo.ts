import { cpus } from 'node:os'
import { join } from 'node:path'
import { gravarJson, pastaDados } from './store'

// Quanto cada parte do Vigia gasta: cada conta do jogo, cada live, a interface, o processo de vídeo (GPU)...
// Somado a cada ciclo (5 s) e gravado a cada 5 min em consumo.json (média do período), com a última hora guardada.
// Serve para decidir o que otimizar com dados do PC de verdade, não do teste.

interface Soma {
  cpu: number
  mem: number
  n: number
}
let somas = new Map<string, Soma>()
let ciclos = 0
let desde = Date.now()
const historico: unknown[] = []

/** A cada ciclo: rótulo de cada processo (pid → "conta streameradm", "live twitch:rodil"...) e a medição. */
export function somarConsumo(rotulo: (pid: number, tipo: string) => string, medicao: Electron.ProcessMetric[]) {
  ciclos++
  for (const m of medicao) {
    const k = rotulo(m.pid, m.type)
    const s = somas.get(k) ?? { cpu: 0, mem: 0, n: 0 }
    s.cpu += m.cpu.percentCPUUsage
    s.mem += (m.memory.workingSetSize ?? 0) / 1024
    s.n++
    somas.set(k, s)
  }
}

/** A cada 5 min: grava a média do período. */
export function gravarConsumo() {
  if (!ciclos) return
  const nucleos = cpus().length
  const itens = [...somas.entries()]
    .map(([item, s]) => ({ item, cpu_pct_de_1_nucleo: Math.round((s.cpu / ciclos) * 10) / 10, memoria_mb: Math.round(s.mem / ciclos) }))
    .sort((a, b) => b.cpu_pct_de_1_nucleo - a.cpu_pct_de_1_nucleo)
  const total = itens.reduce((s, x) => s + x.cpu_pct_de_1_nucleo, 0)
  const registro = {
    de: new Date(desde).toLocaleString('pt-BR'),
    ate: new Date().toLocaleString('pt-BR'),
    nucleos,
    total_pct_de_1_nucleo: Math.round(total * 10) / 10,
    total_pct_do_processador: Math.round((total / nucleos) * 10) / 10,
    itens,
  }
  historico.push(registro)
  if (historico.length > 12) historico.shift()
  try {
    gravarJson(join(pastaDados(), 'consumo.json'), { ultimo: registro, ultima_hora: historico })
  } catch {
    /* disco: ignora */
  }
  somas = new Map()
  ciclos = 0
  desde = Date.now()
}
