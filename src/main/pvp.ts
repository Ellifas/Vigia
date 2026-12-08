import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gravarJson, pastaDados } from './store'

// Histórico do PvP de cada conta, montado só com o que o jogo já manda para a página (nada é pedido ao servidor):
//  - "pvp" com `partida`: o resultado de cada luta assim que acaba, com o replay (os dois times, golpes, dano, desmaios).
//    Vira uma linha resumida em pvp-partidas.jsonl e o replay cru fica em pvp-replays/ (os últimos REPLAYS_MAX).
//  - "pvp" com `historico`: a lista de partidas recentes que o jogo mostra na tela de PvP (sem replay). Completa o
//    que aconteceu com o Vigia fechado.
//  - "pvp" com `rank`, `time`, `casas`, `formacoes` e "pvpMensal" com `eu`: o estado atual de cada conta.
// Formato do replay lido do cliente do jogo (replay.mjs, dez/2026): atores [{s: slot, g: lado 0/1, tr: treinador,
// n: nome, dono, nv, sh, mhp, cs/cx/cy, pas}], golpes [{n, t, pw}], quadros [{t, a: [de, para, golpe, dano, ef*100,
// stab]..., h: [slot, hp]..., m: [slots que desmaiaram], pd: [de, alvo, passiva, dano]..., cu: [de, alvo, passiva, cura]...}].

const REPLAYS_MAX = 400
/** Tipos de mensagem que o monitor precisa repassar para cá (o resto nem é decodificado). */
export const TIPOS_DO_PVP = new Set(['pvp', 'pvpMensal'])
const pasta = () => join(pastaDados(), 'pvp')
const arqPartidas = () => join(pasta(), 'pvp-partidas.jsonl')
const arqHistorico = () => join(pasta(), 'pvp-historico.json')
const arqEstado = () => join(pasta(), 'pvp-estado.json')
const pastaReplays = () => join(pasta(), 'replays')

const lerJ = <T>(a: string, p: T): T => {
  try {
    return existsSync(a) ? (JSON.parse(readFileSync(a, 'utf8')) as T) : p
  } catch {
    return p
  }
}

let vistas: Set<string> | null = null
function jaVista(chave: string) {
  if (!vistas) {
    vistas = new Set()
    try {
      if (existsSync(arqPartidas()))
        for (const l of readFileSync(arqPartidas(), 'utf8').split('\n'))
          if (l.trim())
            try {
              const x = JSON.parse(l)
              vistas.add(`${x.conta}|${x.id}`)
            } catch {
              /* linha quebrada */
            }
    } catch {
      /* ignora */
    }
  }
  if (vistas.has(chave)) return true
  vistas.add(chave)
  return false
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined)
const nomeDe = (x: any) => (x == null ? undefined : typeof x === 'string' ? x : (x.n ?? x.nome ?? x.id))

interface Lutador {
  nome: string
  dono?: string // nick do treinador dono do pokémon
  pid?: number // id interno do pokémon (o mesmo do time salvo)
  nivel?: number
  shiny?: boolean
  hpMax?: number
  casa?: unknown
  passivas?: unknown
  danoCausado: number
  danoDePassiva: number
  danoRecebido: number
  cura: number
  golpes: Record<string, { usos: number; dano: number; tipo?: string; efMedia?: number; _ef?: number }>
  desmaiouEmS?: number
}

// Nicks das contas do usuário (os nomes das contas no Vigia são os nicks no jogo).
let nomesDasContas: () => string[] = () => []
export function definirContas(nomes: () => string[]) {
  nomesDasContas = nomes
}

// No pacote, meuLado 1 = lado 0 do replay e 2 = lado 1 (ladoDoPacote, no replay-tabuleiro.mjs do jogo). A 1ª versão
// lia 1 como lado 1 e trocou os times em ~40% das partidas.
const ladoDoPacote = (v: unknown) => (Number(v) === 1 ? 0 : Number(v) === 2 ? 1 : undefined)
const donoDe = (a: any) => String((a.tr ? a.n : a.dono) ?? '').toLowerCase()

/** Qual lado é o do usuário. Ordem: nick da conta que gravou, nick de qualquer conta dele, o time salvo, o pacote. */
function escolherLado(conta: string, p: any, atores: any[], timeSalvo?: unknown) {
  const lados = (pred: (a: any) => boolean) => [...new Set(atores.filter((a) => (a.g === 0 || a.g === 1) && pred(a)).map((a) => a.g as number))]
  const daConta = lados((a) => donoDe(a) === conta.toLowerCase())
  if (daConta.length === 1) return { lado: daConta[0], como: 'nick' }
  const nicks = nomesDasContas().map((n) => n.toLowerCase())
  const deAlguma = lados((a) => nicks.includes(donoDe(a)))
  if (deAlguma.length === 1) return { lado: deAlguma[0], como: 'nick' }
  if (Array.isArray(timeSalvo) && timeSalvo.length) {
    const ids = new Set(timeSalvo.map(Number))
    const peloTime = lados((a) => !a.tr && ids.has(Number(a.pid)))
    if (peloTime.length === 1) return { lado: peloTime[0], como: 'time salvo' }
  }
  const pacote = ladoDoPacote(p?.meuLado)
  if (pacote !== undefined) return { lado: pacote, como: 'pacote' }
  return { lado: undefined, como: 'nenhum' }
}

/** Resume uma partida (com replay) em uma linha. Formato desconhecido: guarda só o que der. */
export function resumirPartida(conta: string, p: any, timeSalvo?: unknown) {
  const rep = p?.replay
  const atores: any[] = Array.isArray(rep?.atores) ? rep.atores : []
  const escolha = escolherLado(conta, p, atores, timeSalvo)
  const meuLado = escolha.lado
  const golpes: any[] = Array.isArray(rep?.golpes) ? rep.golpes : []
  const passivas: any[] = Array.isArray(rep?.passivas) ? rep.passivas : []
  const porSlot = new Map<number, Lutador & { g?: number }>()
  for (const a of atores) {
    if (a.tr) continue
    porSlot.set(a.s, {
      g: a.g,
      nome: String(a.n ?? '?'),
      dono: a.dono != null ? String(a.dono) : undefined,
      pid: num(a.pid),
      nivel: num(a.nv),
      shiny: a.sh ? true : undefined,
      hpMax: num(a.mhp),
      casa: a.cs ?? (a.cx != null ? [a.cx, a.cy] : undefined),
      passivas: Array.isArray(a.pas) ? a.pas.map((x: any) => nomeDe(passivas[x] ?? x) ?? x) : a.pas,
      danoCausado: 0,
      danoDePassiva: 0,
      danoRecebido: 0,
      cura: 0,
      golpes: {},
    })
  }
  const quadros: any[] = Array.isArray(rep?.quadros) ? rep.quadros : []
  let fimS = 0
  for (const q of quadros) {
    const t = num(q?.t) ?? 0
    fimS = Math.max(fimS, t)
    const a: number[] = Array.isArray(q?.a) ? q.a : []
    for (let i = 0; i + 5 < a.length; i += 6) {
      const de = porSlot.get(a[i])
      const para = porSlot.get(a[i + 1])
      const g = golpes[a[i + 2]]
      const dano = num(a[i + 3]) ?? 0
      if (de) {
        de.danoCausado += dano
        const nome = String(nomeDe(g) ?? `golpe ${a[i + 2]}`)
        const r = (de.golpes[nome] ??= { usos: 0, dano: 0, tipo: g?.t })
        r.usos++
        r.dano += dano
        r._ef = (r._ef ?? 0) + (num(a[i + 4]) ?? 100) / 100
      }
      if (para) para.danoRecebido += dano
    }
    const pd: number[] = Array.isArray(q?.pd) ? q.pd : []
    for (let i = 0; i + 3 < pd.length; i += 4) {
      const de = porSlot.get(pd[i])
      const alvo = porSlot.get(pd[i + 1])
      const dano = num(pd[i + 3]) ?? 0
      if (de) de.danoDePassiva += dano
      if (alvo) alvo.danoRecebido += dano
    }
    const cu: number[] = Array.isArray(q?.cu) ? q.cu : []
    for (let i = 0; i + 3 < cu.length; i += 4) {
      const alvo = porSlot.get(cu[i + 1])
      if (alvo) alvo.cura += num(cu[i + 3]) ?? 0
    }
    for (const s of Array.isArray(q?.m) ? q.m : []) {
      const l = porSlot.get(s)
      if (l && l.desmaiouEmS === undefined) l.desmaiouEmS = t
    }
  }
  // O tempo dos quadros pode vir em ms ou em s: normaliza pela duração da partida.
  const durS = num(p?.duracaoMs) != null ? Math.round(num(p.duracaoMs)! / 1000) : undefined
  const escala = durS && fimS > durS * 5 ? 1 / 1000 : 1
  const lado = (g: number) =>
    [...porSlot.values()]
      .filter((l) => l.g === g)
      .map(({ g: _g, ...l }) => ({
        ...l,
        desmaiouEmS: l.desmaiouEmS !== undefined ? Math.round(l.desmaiouEmS * escala) : undefined,
        sobreviveu: l.desmaiouEmS === undefined,
        golpes: Object.fromEntries(
          Object.entries(l.golpes)
            .sort((x, y) => y[1].dano - x[1].dano)
            .map(([k, v]) => [k, { usos: v.usos, dano: v.dano, tipo: v.tipo, efMedia: v._ef ? Math.round((v._ef / v.usos) * 100) / 100 : undefined }]),
        ),
      }))
      .sort((x, y) => y.danoCausado + y.danoDePassiva - (x.danoCausado + x.danoDePassiva))
  const eu = meuLado ?? 0
  const meuTime = lado(eu)
  const timeOponente = lado(eu === 0 ? 1 : 0)
  // Coerência: quem vence por wipe derrubou o time todo do outro lado. Se só bate com os lados trocados, a partida
  // fica marcada como duvidosa (o resumo do agente não usa duvidosas para os números por pokémon).
  const todos = (l: { sobreviveu: boolean }[]) => l.length > 0 && l.every((x) => !x.sobreviveu)
  let coerencia: 'ok' | 'trocado' | 'sem-checagem' = 'sem-checagem'
  if (p?.motivo === 'wipe' && meuTime.length && timeOponente.length) {
    const certo = p.venci ? todos(timeOponente) && !todos(meuTime) : todos(meuTime) && !todos(timeOponente)
    const invertido = p.venci ? todos(meuTime) && !todos(timeOponente) : todos(timeOponente) && !todos(meuTime)
    coerencia = certo ? 'ok' : invertido ? 'trocado' : 'sem-checagem'
  }
  const duvidosa = meuLado === undefined || coerencia === 'trocado' || escolha.como === 'pacote'
  const soma = (l: { danoCausado: number; danoDePassiva: number }[]) => l.reduce((s, x) => s + x.danoCausado + x.danoDePassiva, 0)
  return {
    conta,
    id: p?.id,
    quando: p?.criadoEm,
    venci: !!p?.venci,
    delta: num(p?.delta),
    pontosAntes: num(p?.antes),
    pontosDepois: num(p?.pontos),
    oponente: p?.oponente?.nick,
    oponentePontos: num(p?.oponente?.pontos),
    motivo: p?.motivo,
    duracaoS: durS,
    amistoso: p?.amistoso || undefined,
    sequencia: p?.sequencia,
    posicao: p?.posicao,
    promoveu: p?.promoveu || undefined,
    rebaixou: p?.rebaixou || undefined,
    lado: escolha.como, // como o lado do usuário foi achado: nick / time salvo / pacote / nenhum
    coerencia,
    duvidosa: duvidosa || undefined,
    placar: {
      danoMeuTime: soma(meuTime),
      danoOponente: soma(timeOponente),
      desmaiosMeus: meuTime.filter((x) => !x.sobreviveu).length,
      desmaiosOponente: timeOponente.filter((x) => !x.sobreviveu).length,
    },
    meuTime,
    timeOponente,
  }
}

function guardarReplay(conta: string, id: unknown, partida: unknown) {
  try {
    mkdirSync(pastaReplays(), { recursive: true })
    writeFileSync(join(pastaReplays(), `${conta}-${String(id).replace(/[^\w-]/g, '_')}.json`), JSON.stringify(partida))
    const arqs = readdirSync(pastaReplays())
    if (arqs.length > REPLAYS_MAX + 20) {
      const velhos = arqs.map((f) => ({ f, t: statSync(join(pastaReplays(), f)).mtimeMs })).sort((a, b) => a.t - b.t)
      for (const v of velhos.slice(0, arqs.length - REPLAYS_MAX)) unlinkSync(join(pastaReplays(), v.f))
    }
  } catch {
    /* disco: ignora */
  }
}

/** Chamado para cada mensagem recebida de cada conta. Nunca lança erro. */
export function registrarPvp(conta: string, m: any) {
  try {
    if (m?.t === 'pvpMensal' && m.eu) {
      atualizarEstado(conta, { mensal: { mes: m.mes, ...m.eu, vistoEm: Date.now() } })
      return
    }
    if (m?.t !== 'pvp') return
    mkdirSync(pasta(), { recursive: true })
    const p = m.partida
    if (p && p.id != null && !jaVista(`${conta}|${p.id}`)) {
      appendFileSync(arqPartidas(), JSON.stringify(resumirPartida(conta, p, estadoPvp()[conta]?.time)) + '\n')
      guardarReplay(conta, p.id, p)
    }
    if (Array.isArray(m.historico) && m.historico.length) {
      const h = lerJ<Record<string, Record<string, unknown>>>(arqHistorico(), {})
      const d = (h[conta] ??= {})
      for (const x of m.historico) if (x?.id != null) d[String(x.id)] = { ...(d[String(x.id)] as object), ...x }
      const ids = Object.keys(d)
      if (ids.length > 3000) for (const id of ids.sort((a, b) => Number(a) - Number(b)).slice(0, ids.length - 3000)) delete d[id]
      gravarJson(arqHistorico(), h)
    }
    const est: Record<string, unknown> = {}
    for (const k of ['rank', 'posicao', 'time', 'casas', 'formacoes', 'regras', 'posicaoFinal', 'corteFinal']) if (m[k] !== undefined) est[k] = m[k]
    if (m.timeSalvo !== undefined) est.time = m.timeSalvo
    if (m.casasSalvas !== undefined) est.casas = m.casasSalvas
    if (m.decaiu) est.ultimoDecaimento = { ...m.decaiu, em: Date.now() }
    if (Object.keys(est).length) atualizarEstado(conta, est)
  } catch {
    /* formato novo do jogo: não derruba nada */
  }
}

function atualizarEstado(conta: string, novo: Record<string, unknown>) {
  mkdirSync(pasta(), { recursive: true })
  const e = lerJ<Record<string, Record<string, unknown>>>(arqEstado(), {})
  e[conta] = { ...e[conta], ...novo, atualizadoEm: Date.now() }
  gravarJson(arqEstado(), e)
}

/** Na abertura: se ainda não há placar da temporada, usa a última amostra de "pvpMensal" do catálogo de mensagens
 *  (leitura/), quando ela veio de uma conta só (dá para saber de quem é). */
export function semearDoCatalogo(pastaLeitura: string) {
  try {
    const indice = lerJ<any>(join(pastaLeitura, 'indice.json'), null)
    const contas: string[] = indice?.tipos?.pvpMensal?.contas ?? []
    if (contas.length !== 1 || estadoPvp()[contas[0]]?.mensal) return
    const m = lerJ<any>(join(pastaLeitura, 'mensagens', 'pvpMensal.json'), null)
    if (m?.eu) atualizarEstado(contas[0], { mensal: { mes: m.mes, ...m.eu, vistoEm: indice.tipos.pvpMensal.ultimaEm } })
  } catch {
    /* ignora */
  }
}

/** Refaz os resumos a partir dos replays guardados quando a forma de resumir muda (ex.: a correção dos lados).
 *  Partida sem replay guardado fica como estava, marcada como duvidosa. */
const VERSAO_RESUMO = 2
const arqReplay = (conta: string, id: unknown) => join(pastaReplays(), `${conta}-${String(id).replace(/[^\w-]/g, '_')}.json`)
export function reprocessarSeNecessario() {
  try {
    const arqVersao = join(pasta(), 'versao.json')
    if (!existsSync(arqPartidas()) || lerJ<any>(arqVersao, {}).resumo === VERSAO_RESUMO) return null
    const estado = estadoPvp()
    let refeitas = 0
    let semReplay = 0
    const linhas = partidasPvp().map((x) => {
      const bruto = lerJ<any>(arqReplay(x.conta, x.id), null)
      if (bruto) {
        refeitas++
        return resumirPartida(x.conta, bruto, estado[x.conta]?.time)
      }
      semReplay++
      return { ...x, duvidosa: true }
    })
    writeFileSync(arqPartidas() + '.tmp', linhas.map((l) => JSON.stringify(l)).join('\n') + (linhas.length ? '\n' : ''))
    renameSync(arqPartidas() + '.tmp', arqPartidas())
    gravarJson(arqVersao, { resumo: VERSAO_RESUMO })
    vistas = null
    return { refeitas, semReplay, duvidosas: linhas.filter((l) => l.duvidosa).length }
  } catch {
    return null
  }
}

// ------------------------------------------------------------------ para o agente

export function partidasPvp(): ReturnType<typeof resumirPartida>[] {
  const r: ReturnType<typeof resumirPartida>[] = []
  try {
    if (existsSync(arqPartidas()))
      for (const l of readFileSync(arqPartidas(), 'utf8').split('\n'))
        if (l.trim())
          try {
            r.push(JSON.parse(l))
          } catch {
            /* ignora */
          }
  } catch {
    /* ignora */
  }
  return r
}

export const historicoPvp = () => lerJ<Record<string, Record<string, any>>>(arqHistorico(), {})
export const estadoPvp = () => lerJ<Record<string, Record<string, any>>>(arqEstado(), {})
