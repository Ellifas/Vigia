import { useEffect, useMemo, useState } from 'react'
import type { DadosPvpContas, MetaDados, MetaJogador, MetaPk, MeuPokemon, TierItem } from '@shared/types'
import {
  CASAS,
  MAX_CX,
  MIN_CX,
  MAX_NO_TABULEIRO,
  buscarCompsFechadas,
  ehComposicaoFechada,
  estatisticasDePosicao,
  pesoDoJogador,
  sugerirPosicoes,
  type EstatPosicoes,
  type Sugestao,
} from '@shared/tabuleiro'
import { api } from '../api'

const FONTE = 'https://iampiscis.github.io/pokepocketferramentas/'
const spriteUrl = (looktype: number) => `${FONTE}calculadora/jogo/sprites-png/${looktype}.png`

const COR_TIER: Record<string, string> = {
  'S+': '#ff4d6d', 'S-': '#ff7a45', 'A+': '#ffb020', A: '#f5d142', 'A-': '#c8e05a', 'B+': '#7ed957', B: '#4cc9a0', 'B-': '#3fb5d9', C: '#6b8afd', D: '#9a8cb8',
}

const wrTexto = (j: MetaJogador) => {
  const tot = j.vitorias + j.derrotas
  return tot > 0 ? `${Math.round((j.vitorias / tot) * 100)}%` : '—'
}

export function Sprite(p: { looktype?: number; speciesId?: number; tam?: number }) {
  return <SpriteInterno key={`${p.looktype}-${p.speciesId}`} {...p} />
}

function SpriteInterno({ looktype, speciesId, tam = 40 }: { looktype?: number; speciesId?: number; tam?: number }) {
  const opcoes = [looktype, speciesId != null ? 60000 + speciesId : undefined].filter((x): x is number => x != null)
  const [i, setI] = useState(0)
  if (i >= opcoes.length) return <span className="sprite-falta" style={{ width: tam, height: tam }}>?</span>
  return <img className="sprite" src={spriteUrl(opcoes[i])} width={tam} height={tam} onError={() => setI(i + 1)} alt="" />
}

interface Peca {
  casa: number
  pk: Pick<MetaPk, 'looktype' | 'speciesId' | 'nome'>
  rotulo?: string
}

// Desenha o tabuleiro do SEU lado: fileira 0 (frente, encostada no inimigo) em cima.
export function Tabuleiro({ pecas = [], calor }: { pecas?: Peca[]; calor?: number[] }) {
  const porCasa = new Map(pecas.map((p) => [p.casa, p]))
  const largura = MAX_CX - MIN_CX + 1
  return (
    <div className="tabuleiro-quadro">
      <div className="lado-inimigo">▲ inimigo</div>
      <div className="tabuleiro" style={{ gridTemplateColumns: `repeat(${largura}, 1fr)` }}>
        {CASAS.map((c) => {
          const p = porCasa.get(c.casa)
          const q = calor?.[c.casa] ?? 0
          return (
            <div
              key={c.casa}
              className={`casa f${c.fileira} ${p ? 'ocupada' : ''}`}
              style={{ gridColumn: c.cx - MIN_CX + 1, gridRow: c.fileira + 1, background: calor ? `rgba(255, 92, 120, ${0.08 + q * 0.85})` : undefined }}
              title={`Casa ${c.casa} · fileira ${c.fileira + 1}${calor ? ` · ${Math.round(q * 100)}%` : ''}`}
            >
              {p && <Sprite looktype={p.pk.looktype} speciesId={p.pk.speciesId} tam={44} />}
              {p?.rotulo && <small>{p.rotulo}</small>}
              {!p && calor && q > 0 && <small>{Math.round(q * 100)}%</small>}
            </div>
          )
        })}
      </div>
      <div className="lado-meu">▼ seu treinador</div>
    </div>
  )
}

type Aba = 'tier' | 'top' | 'calor' | 'montar'

export function PvP() {
  const [meta, setMeta] = useState<MetaDados | null>(null)
  const [contasPvp, setContasPvp] = useState<DadosPvpContas>({ estado: {}, pokemons: [] })
  const [carregando, setCarregando] = useState(false)
  const [aba, setAba] = useState<Aba>('montar')

  const carregar = async (forcar = false) => {
    setCarregando(true)
    const [m, cp] = await Promise.all([api.obterMeta(forcar), api.obterPvpContas().catch(() => ({ estado: {}, pokemons: [] }))])
    setMeta(m)
    setContasPvp(cp)
    setCarregando(false)
  }
  useEffect(() => {
    void carregar()
  }, [])

  const todos = useMemo(() => [...(meta?.posicionamento?.jogadores ?? []), ...(meta?.posicionamento?.outros ?? [])], [meta])

  // Estatística ponderada pela qualidade de cada jogador (pos + pontos + taxa de vitória).
  const indice = useMemo(() => {
    const alcance = new Map<number, Map<number, number>>()
    const info = new Map<number, MetaPk & { usos: number }>()
    for (const j of todos)
      for (const p of j.pks) {
        if (p.casa == null) continue
        if (p.alcance) {
          const a = alcance.get(p.speciesId) ?? new Map()
          a.set(p.alcance, (a.get(p.alcance) ?? 0) + 1)
          alcance.set(p.speciesId, a)
        }
        const i = info.get(p.speciesId)
        info.set(p.speciesId, { ...p, usos: (i?.usos ?? 0) + 1 })
      }
    const alcanceDe = (id: number) => {
      const a = alcance.get(id)
      return a ? [...a.entries()].sort((x, y) => y[1] - x[1])[0][0] : 1
    }
    return {
      alcanceDe,
      info,
      est: estatisticasDePosicao(
        todos.map((j) => ({ pos: j.pos, pontos: j.pontos, vitorias: j.vitorias, derrotas: j.derrotas, pks: j.pks })),
      ),
    }
  }, [todos])

  return (
    <div className="pagina-interna pvp" style={{ maxWidth: 1400 }}>
      <div className="pvp-topo">
        <h1>PvP ranqueado</h1>
        <div className="segmentos">
          {(
            [
              ['montar', 'Montar time'],
              ['top', 'Times do top'],
              ['calor', 'Onde cada um joga'],
              ['tier', 'Tier list'],
            ] as [Aba, string][]
          ).map(([id, r]) => (
            <button key={id} className={aba === id ? 'ativo' : ''} onClick={() => setAba(id)}>
              {r}
            </button>
          ))}
        </div>
        <span className="espaco" />
        <button className="fantasma" onClick={() => void carregar(true)} disabled={carregando}>
          {carregando ? 'Atualizando…' : '↻ Atualizar dados'}
        </button>
      </div>
      <p className="fonte">
        Dados do meta: <a href={FONTE} target="_blank" rel="noreferrer">Pokepocket Ferramentas</a> (partidas ranqueadas Mestre+, atualiza 2x por dia).
        {meta?.tier && ` Versão do jogo ${meta.tier.versaoJogo} · gerado ${new Date(meta.tier.geradoEm).toLocaleString('pt-BR')}.`}
        {meta?.erro && <span className="erro"> {meta.erro}</span>}
      </p>

      {!meta?.posicionamento ? (
        <div className="vazio">{carregando ? 'Baixando dados do meta…' : 'Sem dados do meta ainda.'}</div>
      ) : (
        <>
          {aba === 'montar' && <MontarTime indice={indice} todos={todos} tier={meta.tier?.janelas?.dia?.tiers ?? []} contasPvp={contasPvp} />}
          {aba === 'top' && <TimesDoTop jogadores={meta.posicionamento.jogadores} outros={meta.posicionamento.outros} />}
          {aba === 'calor' && <MapaDeCalor indice={indice} />}
          {aba === 'tier' && meta.tier && <TierList janelas={meta.tier.janelas} />}
        </>
      )}
    </div>
  )
}

function TierList({ janelas }: { janelas: NonNullable<MetaDados['tier']>['janelas'] }) {
  const [janela, setJanela] = useState('dia')
  const j = janelas[janela]
  return (
    <div>
      <div className="segmentos">
        {Object.keys(janelas).map((k) => (
          <button key={k} className={k === janela ? 'ativo' : ''} onClick={() => setJanela(k)}>
            {{ dia: 'Últimas 24h', semana: 'Semana', mes: 'Mês' }[k] ?? k}
          </button>
        ))}
        {j && <span className="dica"> {j.partidas.toLocaleString('pt-BR')} partidas</span>}
      </div>
      {j?.tiers.map((t) => (
        <div key={t.tier} className="tier-linha">
          <div className="tier-rotulo" style={{ background: COR_TIER[t.tier] ?? '#888' }}>
            {t.tier}
          </div>
          <div className="tier-itens">
            {t.itens.map((it: TierItem) => (
              <div key={it.speciesId} className="tier-item" title={`${it.nome}\nTipos: ${it.tipos.join('/')}\nUso: ${it.uso}% · Vitórias: ${it.vitorias}% · Uso no top 100: ${it.usoTopo}%`}>
                <Sprite looktype={it.looktype} speciesId={it.speciesId} />
                <span>{it.nome}</span>
                <small>
                  {it.vitorias}% vit · {it.usoTopo}% top
                </small>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function TimesDoTop({ jogadores, outros }: { jogadores: MetaJogador[]; outros: MetaJogador[] }) {
  const lista = [...jogadores, ...outros].sort((a, b) => a.pos - b.pos)
  const [sel, setSel] = useState(lista[0]?.nick)
  const j = lista.find((x) => x.nick === sel) ?? lista[0]
  return (
    <div className="duas-colunas">
      <ul className="lista-jogadores">
        {lista.map((x) => (
          <li key={x.nick} className={x.nick === j?.nick ? 'ativo' : ''} onClick={() => setSel(x.nick)}>
            <b>#{x.pos}</b> {x.nick}
            {x.guild && (
              <span className="guild" style={{ color: x.guild.cor }}>
                [{x.guild.tag}]
              </span>
            )}
            <small>
              {x.pontos} pts · {x.vitorias}V/{x.derrotas}D ({wrTexto(x)}) · peso {pesoDoJogador(x).toFixed(2)}×
            </small>
            <span className="mini-sprites">
              {x.pks.map((p) => (
                <Sprite key={p.speciesId + '-' + p.casa} looktype={p.looktype} speciesId={p.speciesId} tam={22} />
              ))}
            </span>
          </li>
        ))}
      </ul>
      {j && (
        <div>
          <h2>
            #{j.pos} {j.nick}
          </h2>
          <Tabuleiro pecas={j.pks.filter((p) => p.casa != null).map((p) => ({ casa: p.casa!, pk: p, rotulo: `${p.alcance ?? '?'}↔ · ${p.ordem ?? ''}º` }))} />
          <table className="tabela">
            <thead>
              <tr>
                <th>Ordem</th>
                <th>Pokémon</th>
                <th>Casa</th>
                <th>Alcance</th>
              </tr>
            </thead>
            <tbody>
              {[...j.pks].sort((a, b) => (a.ordem ?? 9) - (b.ordem ?? 9)).map((p) => (
                <tr key={p.speciesId + '-' + p.casa}>
                  <td>{p.ordem}º</td>
                  <td>
                    <Sprite looktype={p.looktype} speciesId={p.speciesId} tam={24} /> {p.nome}
                  </td>
                  <td>
                    {p.casa} (fileira {p.casa != null ? CASAS[p.casa].fileira + 1 : '?'})
                  </td>
                  <td>{p.alcance === 1 ? 'corpo a corpo' : `${p.alcance} casas`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

type Indice = {
  est: EstatPosicoes
  alcanceDe: (id: number) => number
  info: Map<number, MetaPk & { usos: number }>
}

function MapaDeCalor({ indice }: { indice: Indice }) {
  const especies = [...indice.info.values()].sort((a, b) => b.usos - a.usos)
  const [sel, setSel] = useState(especies[0]?.speciesId)
  const mPeso = indice.est.casas.get(sel ?? -1)
  const mBruto = indice.est.usosBrutos.get(sel ?? -1)
  const maxPeso = mPeso && mPeso.size ? Math.max(...mPeso.values()) : 1
  const totalPeso = mPeso ? [...mPeso.values()].reduce((s, v) => s + v, 0) : 0
  const totalBruto = mBruto ? [...mBruto.values()].reduce((s, v) => s + v, 0) : 0
  const calor = CASAS.map((c) => (mPeso?.get(c.casa) ?? 0) / maxPeso)
  const porFileira = [0, 1, 2, 3, 4].map((f) => CASAS.filter((c) => c.fileira === f).reduce((s, c) => s + (mPeso?.get(c.casa) ?? 0), 0))
  return (
    <div className="duas-colunas">
      <div className="grade-especies">
        {especies.map((e) => (
          <button key={e.speciesId} className={e.speciesId === sel ? 'ativo' : ''} onClick={() => setSel(e.speciesId)} title={e.nome}>
            <Sprite looktype={e.looktype} speciesId={e.speciesId} tam={36} />
            <small>{e.usos}×</small>
          </button>
        ))}
      </div>
      <div>
        <h2>{indice.info.get(sel ?? -1)?.nome}</h2>
        <p className="dica">
          Visto {totalBruto}× nos times do top (ponderado por ranking, PR e taxa de vitória) · alcance {indice.alcanceDe(sel ?? -1)} · por fileira (frente→fundo):{' '}
          {porFileira.map((n) => `${totalPeso ? Math.round((n / totalPeso) * 100) : 0}%`).join(' / ')}
        </p>
        <Tabuleiro calor={calor} />
      </div>
    </div>
  )
}

interface TimeImportado {
  conta: string
  origem: 'time-pvp' | 'top-poder'
  especies: number[]
  casasAtuais: Record<number, number>
}

function extrairTimeDaConta(conta: string, dados: DadosPvpContas, porNome: Map<string, number>): TimeImportado | null {
  const meus = dados.pokemons.filter((p) => p.conta === conta)
  const porId = new Map<number, MeuPokemon>()
  for (const p of meus) if (p.id != null) porId.set(p.id, p)

  const est = dados.estado[conta]
  const timeSalvo = Array.isArray(est?.time) ? est.time : []
  const casasBrutas = est?.casas
  const especies: number[] = []
  const casasAtuais: Record<number, number> = {}

  const casaDe = (pid: number | undefined, idx: number, item?: any): number | undefined => {
    const direta = Number(item?.casa ?? item?.cs)
    if (Number.isFinite(direta) && CASAS[direta]) return direta
    if (Array.isArray(casasBrutas)) {
      const v = Number(casasBrutas[idx])
      if (Number.isFinite(v) && CASAS[v]) return v
    } else if (casasBrutas && typeof casasBrutas === 'object' && pid != null) {
      const v = Number((casasBrutas as Record<string, unknown>)[String(pid)])
      if (Number.isFinite(v) && CASAS[v]) return v
    }
    return undefined
  }

  // 1) Tenta o time oficial salvo no PvP da conta (ids internos cruzados com welcome).
  if (timeSalvo.length) {
    timeSalvo.forEach((item, idx) => {
      if (especies.length >= MAX_NO_TABULEIRO) return
      const pid = typeof item === 'number' || typeof item === 'string' ? Number(item) : Number((item as any)?.id ?? (item as any)?.pid)
      const pk = Number.isFinite(pid) ? porId.get(pid) : undefined
      const speciesId =
        pk?.speciesId ??
        (typeof item === 'object' && item ? Number((item as any).speciesId) || porNome.get(String((item as any).nome ?? '').toLowerCase()) : undefined)
      if (!speciesId || especies.includes(speciesId)) return
      especies.push(speciesId)
      const c = casaDe(Number.isFinite(pid) ? pid : undefined, idx, item)
      if (c != null) casasAtuais[speciesId] = c
    })
    if (especies.length) return { conta, origem: 'time-pvp', especies, casasAtuais }
  }

  // 2) Fallback: top 5 Pokémon mais fortes da conta (por poder) quando a tela de PvP ainda não foi aberta.
  const top5 = [...meus]
    .filter((p) => p.speciesId != null)
    .sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0))
  for (const p of top5) {
    if (especies.length >= MAX_NO_TABULEIRO) break
    if (p.speciesId != null && !especies.includes(p.speciesId)) especies.push(p.speciesId)
  }
  return especies.length ? { conta, origem: 'top-poder', especies, casasAtuais } : null
}

function MontarTime({
  indice,
  todos,
  tier,
  contasPvp,
}: {
  indice: Indice
  todos: MetaJogador[]
  tier: { tier: string; itens: TierItem[] }[]
  contasPvp: DadosPvpContas
}) {
  const [time, setTime] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('vigia-time') ?? '[]')
    } catch {
      return []
    }
  })
  const [busca, setBusca] = useState('')
  const [modo, setModo] = useState<'auto' | 'global'>('auto')
  const [nickFixado, setNickFixado] = useState<string | null>(null)
  const [contaImportada, setContaImportada] = useState<string | null>(null)
  const [origemImportada, setOrigemImportada] = useState<'time-pvp' | 'top-poder' | null>(null)
  const [casasAtuais, setCasasAtuais] = useState<Record<number, number>>({})
  useEffect(() => localStorage.setItem('vigia-time', JSON.stringify(time)), [time])

  const tierDe = useMemo(() => {
    const m = new Map<number, string>()
    for (const t of tier) for (const i of t.itens) m.set(i.speciesId, t.tier)
    return m
  }, [tier])

  // Catálogo: tudo que aparece no top + tier list + pokémons das contas do usuário.
  const catalogo = useMemo(() => {
    const m = new Map<number, { speciesId: number; nome: string; looktype: number; usos: number }>()
    for (const p of indice.info.values()) m.set(p.speciesId, { speciesId: p.speciesId, nome: p.nome, looktype: p.looktype, usos: p.usos })
    for (const t of tier) for (const i of t.itens) if (!m.has(i.speciesId)) m.set(i.speciesId, { speciesId: i.speciesId, nome: i.nome, looktype: i.looktype, usos: 0 })
    for (const p of contasPvp.pokemons)
      if (p.speciesId != null && !m.has(p.speciesId))
        m.set(p.speciesId, { speciesId: p.speciesId, nome: p.nome, looktype: p.looktype ?? 60000 + p.speciesId, usos: 0 })
    return [...m.values()].sort((a, b) => b.usos - a.usos)
  }, [indice, tier, contasPvp.pokemons])

  const porNome = useMemo(() => new Map(catalogo.map((e) => [e.nome.toLowerCase(), e.speciesId])), [catalogo])

  const nomesContas = useMemo(() => {
    const s = new Set<string>([...Object.keys(contasPvp.estado), ...contasPvp.pokemons.map((p) => p.conta)])
    return [...s].sort()
  }, [contasPvp])

  const importarConta = (conta: string) => {
    const imp = extrairTimeDaConta(conta, contasPvp, porNome)
    if (!imp) return
    setTime(imp.especies)
    setCasasAtuais(imp.casasAtuais)
    setContaImportada(conta)
    setOrigemImportada(imp.origem)
    setNickFixado(null)
  }

  const filtrados = catalogo.filter((e) => !time.includes(e.speciesId) && e.nome.toLowerCase().includes(busca.toLowerCase())).slice(0, 60)
  const doTime = useMemo(
    () => time.map((id) => catalogo.find((e) => e.speciesId === id)).filter((x): x is NonNullable<typeof x> => !!x),
    [time, catalogo],
  )

  // Jogadores do Top que usam EXATAMENTE a mesma composição fechada (ordenados pelo melhor jogador).
  const compsFechadas = useMemo(() => buscarCompsFechadas(time, todos), [time, todos])

  // Times do top mais parecidos com o seu (desempate pela qualidade do jogador).
  const parecidos = useMemo(() => {
    if (!time.length) return []
    const setTime = new Set(time)
    return todos
      .map((j) => {
        const vistos = new Set<number>()
        for (const p of j.pks) if (setTime.has(p.speciesId)) vistos.add(p.speciesId)
        return {
          j,
          comuns: vistos.size,
          fechada: ehComposicaoFechada(time, j.pks),
          peso: pesoDoJogador(j),
        }
      })
      .filter((x) => x.comuns > 0)
      .sort((a, b) => Number(b.fechada) - Number(a.fechada) || b.comuns - a.comuns || b.peso - a.peso || a.j.pos - b.j.pos)
      .slice(0, 8)
  }, [time, todos])

  // No modo Auto: se o usuário fixou um jogador, usa ele; senão, usa o melhor jogador com composição fechada idêntica.
  const jogadorReferencia = useMemo<MetaJogador | null>(() => {
    if (modo === 'global') return null
    if (nickFixado) return todos.find((j) => j.nick === nickFixado) ?? null
    return compsFechadas[0] ?? null
  }, [modo, nickFixado, todos, compsFechadas])

  const sugestoes: Sugestao[] = useMemo(
    () =>
      sugerirPosicoes(
        doTime.map((e) => ({ speciesId: e.speciesId, alcance: indice.alcanceDe(e.speciesId) })),
        indice.est,
        jogadorReferencia,
      ),
    [doTime, indice, jogadorReferencia],
  )

  const add = (id: number) => {
    if (time.length >= MAX_NO_TABULEIRO) return
    setTime([...time, id])
    setNickFixado(null)
  }

  const remover = (id: number) => {
    setTime(time.filter((x) => x !== id))
    setNickFixado(null)
    setCasasAtuais((c) => {
      const n = { ...c }
      delete n[id]
      return n
    })
  }

  const temCasasAtuais = Object.keys(casasAtuais).length > 0

  return (
    <div className="duas-colunas">
      <div>
        {nomesContas.length > 0 && (
          <div className="cartao" style={{ padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13 }}>Importar time da conta:</strong>
              {nomesContas.map((nome) => (
                <button
                  key={nome}
                  className={contaImportada === nome ? 'primario' : 'fantasma'}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => importarConta(nome)}
                >
                  {nome}
                </button>
              ))}
            </div>
            {contaImportada && (
              <small className="dica" style={{ display: 'block', marginTop: 6 }}>
                {origemImportada === 'time-pvp'
                  ? `Time de PvP lido de ${contaImportada}${temCasasAtuais ? ' (comparando suas casas atuais com as dos top players)' : ''}.`
                  : `Top 5 por poder de ${contaImportada} (abra a tela de PvP no jogo uma vez para puxar as casas salvas).`}
              </small>
            )}
          </div>
        )}

        <h2>
          Seu time ({time.length}/{MAX_NO_TABULEIRO})
        </h2>
        <div className="time-atual">
          {doTime.map((e) => (
            <button key={e.speciesId} className="chip" onClick={() => remover(e.speciesId)} title="Tirar do time">
              <Sprite looktype={e.looktype} speciesId={e.speciesId} tam={28} /> {e.nome} ✕
            </button>
          ))}
          {!time.length && <span className="dica">Escolha até 5 Pokémon abaixo ou importe de uma conta.</span>}
        </div>
        <input placeholder="Buscar Pokémon…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <div className="grade-especies">
          {filtrados.map((e) => (
            <button key={e.speciesId} onClick={() => add(e.speciesId)} title={e.nome} disabled={time.length >= MAX_NO_TABULEIRO}>
              <Sprite looktype={e.looktype} speciesId={e.speciesId} tam={36} />
              <small>
                {tierDe.get(e.speciesId) ?? ''} {e.usos ? `${e.usos}×` : ''}
              </small>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Posições sugeridas</h2>
          <span className="espaco" />
          <div className="segmentos">
            <button
              className={modo === 'auto' ? 'ativo' : ''}
              onClick={() => {
                setModo('auto')
                setNickFixado(null)
              }}
              title="Se algum jogador do Top usar essa mesma composição fechada, aplica as casas exatas do melhor jogador; caso contrário usa o consenso ponderado pela qualidade dos jogadores."
            >
              Auto (comp → top)
            </button>
            <button
              className={modo === 'global' ? 'ativo' : ''}
              onClick={() => {
                setModo('global')
                setNickFixado(null)
              }}
              title="Ignora comps fechadas e usa sempre as casas mais fortes ponderadas pela qualidade dos jogadores do Top."
            >
              Ponderado global
            </button>
          </div>
        </div>

        {compsFechadas.length > 0 && modo === 'auto' && (
          <div className="cartao" style={{ padding: '10px 12px', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="estado e-ok">Comp fechada no Top ({compsFechadas.length})</span>
              {compsFechadas.map((j) => {
                const ativo = jogadorReferencia?.nick === j.nick
                return (
                  <button
                    key={j.nick}
                    className={ativo ? 'primario' : 'fantasma'}
                    style={{ padding: '3px 9px', fontSize: 12 }}
                    onClick={() => setNickFixado(j.nick)}
                    title={`${j.pontos} pts · ${j.vitorias}V/${j.derrotas}D (${wrTexto(j)}) · peso ${pesoDoJogador(j).toFixed(2)}×`}
                  >
                    #{j.pos} {j.nick} · {wrTexto(j)} ({pesoDoJogador(j).toFixed(1)}×)
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <p className="dica">
          {jogadorReferencia ? (
            <>
              Usando a formação exata de <b>#{jogadorReferencia.pos} {jogadorReferencia.nick}</b> ({jogadorReferencia.pontos} pts · {wrTexto(jogadorReferencia)} WR · peso{' '}
              <b>{pesoDoJogador(jogadorReferencia).toFixed(2)}×</b>)
              {nickFixado ? ' (selecionado)' : ' — melhor jogador usando essa composição fechada'}.
              {nickFixado && (
                <>
                  {' '}
                  <button className="icone" style={{ display: 'inline', padding: '0 4px', textDecoration: 'underline' }} onClick={() => setNickFixado(null)}>
                    voltar ao automático
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              Nenhuma composição fechada idêntica encontrada no Top. Alocando cada Pokémon pela <b>casa exata ponderada pela qualidade dos jogadores</b> (ranking, pontuação e taxa de vitória).
            </>
          )}
        </p>

        <Tabuleiro
          pecas={sugestoes.map((s) => {
            const e = catalogo.find((x) => x.speciesId === s.speciesId)!
            const rotulo =
              s.fonte === 'comp-exata'
                ? `C${s.casa} · #${s.jogadorRef?.pos ?? ''}`
                : s.fonte === 'meta-casa'
                  ? `C${s.casa} · ${Math.round(s.confianca * 100)}%`
                  : s.fonte === 'meta'
                    ? `F${CASAS[s.casa].fileira + 1} · ${Math.round(s.confianca * 100)}%`
                    : 'padrão'
            return { casa: s.casa, pk: e, rotulo }
          })}
        />

        {sugestoes.length > 0 && (
          <table className="tabela" style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th>Pokémon</th>
                {temCasasAtuais && <th>Atual</th>}
                <th>Sugerida</th>
                <th>Casas mais fortes no Top (ponderado)</th>
              </tr>
            </thead>
            <tbody>
              {sugestoes.map((s) => {
                const e = catalogo.find((x) => x.speciesId === s.speciesId)!
                const c = CASAS[s.casa]
                const atual = casasAtuais[s.speciesId]
                const igual = atual != null && atual === s.casa
                return (
                  <tr key={s.speciesId}>
                    <td>
                      <Sprite looktype={e.looktype} speciesId={e.speciesId} tam={24} /> <b>{e.nome}</b>
                    </td>
                    {temCasasAtuais && (
                      <td className="num">
                        {atual != null ? (
                          <span className={`estado ${igual ? 'e-ok' : 'e-carregando'}`}>
                            Casa {atual} {igual ? '✓' : `→ ${s.casa}`}
                          </span>
                        ) : (
                          <span className="t3">—</span>
                        )}
                      </td>
                    )}
                    <td className="num">
                      <b>Casa {s.casa}</b>{' '}
                      <small className="t3">
                        (F{c.fileira + 1}
                        {s.fonte === 'comp-exata' && s.jogadorRef ? ` · #${s.jogadorRef.pos}` : ''})
                      </small>
                    </td>
                    <td className="num">
                      {s.topCasas.length > 0 ? (
                        <small>
                          {s.topCasas.map((tc) => `C${tc.casa} (${Math.round(tc.pct * 100)}%, ${tc.usos}×)`).join(' · ')}
                        </small>
                      ) : (
                        <small className="t3">sem dados no top (alcance {indice.alcanceDe(s.speciesId)})</small>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        {parecidos.length > 0 && (
          <>
            <h2 style={{ marginTop: 18 }}>Times do top parecidos com o seu</h2>
            <p className="dica" style={{ marginTop: -8 }}>
              Ordenados por composição fechada, peças em comum e qualidade do jogador. Clique para aplicar as casas dele.
            </p>
            <ul className="lista-jogadores">
              {parecidos.map(({ j, comuns, fechada, peso }) => {
                const ativo = jogadorReferencia?.nick === j.nick
                return (
                  <li
                    key={j.nick}
                    className={ativo ? 'ativo' : ''}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setModo('auto')
                      setNickFixado(ativo && nickFixado === j.nick ? null : j.nick)
                    }}
                    title="Clique para aplicar as casas desse jogador no tabuleiro"
                  >
                    <b>#{j.pos}</b> {j.nick}
                    {fechada && <span className="estado e-ok">comp fechada</span>}
                    <small>
                      {comuns}/{time.length} em comum · {j.pontos} pts · {wrTexto(j)} WR · peso {peso.toFixed(2)}×{ativo ? ' · aplicado' : ''}
                    </small>
                    <span className="mini-sprites">
                      {j.pks.map((p) => (
                        <span key={p.speciesId + '-' + p.casa} className={time.includes(p.speciesId) ? 'comum' : ''}>
                          <Sprite looktype={p.looktype} speciesId={p.speciesId} tam={22} />
                        </span>
                      ))}
                    </span>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
