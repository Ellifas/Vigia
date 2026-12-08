import { useEffect, useMemo, useState } from 'react'
import type { MetaDados, MetaJogador, MetaPk, TierItem } from '@shared/types'
import { CASAS, MAX_CX, MIN_CX, MAX_NO_TABULEIRO, estatisticasDePosicao, sugerirPosicoes, type EstatPosicoes, type Sugestao } from '@shared/tabuleiro'
import { api } from '../api'

const FONTE = 'https://iampiscis.github.io/pokepocketferramentas/'
const spriteUrl = (looktype: number) => `${FONTE}calculadora/jogo/sprites-png/${looktype}.png`

const COR_TIER: Record<string, string> = {
  'S+': '#ff4d6d', 'S-': '#ff7a45', 'A+': '#ffb020', A: '#f5d142', 'A-': '#c8e05a', 'B+': '#7ed957', B: '#4cc9a0', 'B-': '#3fb5d9', C: '#6b8afd', D: '#9a8cb8',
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
  const [carregando, setCarregando] = useState(false)
  const [aba, setAba] = useState<Aba>('montar')

  const carregar = async (forcar = false) => {
    setCarregando(true)
    setMeta(await api.obterMeta(forcar))
    setCarregando(false)
  }
  useEffect(() => void carregar(), [])

  const todos = useMemo(() => [...(meta?.posicionamento?.jogadores ?? []), ...(meta?.posicionamento?.outros ?? [])], [meta])

  // Estatística de posições: para cada espécie, em quais casas os top players a colocam.
  const indice = useMemo(() => {
    const pesos = new Map<number, Map<number, number>>()
    const alcance = new Map<number, Map<number, number>>()
    const info = new Map<number, MetaPk & { usos: number }>()
    for (const j of todos)
      for (const p of j.pks) {
        if (p.casa == null) continue
        const m = pesos.get(p.speciesId) ?? new Map()
        m.set(p.casa, (m.get(p.casa) ?? 0) + 1)
        pesos.set(p.speciesId, m)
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
    return { pesos, alcanceDe, info, est: estatisticasDePosicao(todos.map((j) => j.pks)) }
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
          {aba === 'montar' && <MontarTime indice={indice} todos={todos} tier={meta.tier?.janelas?.dia?.tiers ?? []} />}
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
              {x.pontos} pts · {x.vitorias}V/{x.derrotas}D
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
  pesos: Map<number, Map<number, number>>
  est: EstatPosicoes
  alcanceDe: (id: number) => number
  info: Map<number, MetaPk & { usos: number }>
}

function MapaDeCalor({ indice }: { indice: Indice }) {
  const especies = [...indice.info.values()].sort((a, b) => b.usos - a.usos)
  const [sel, setSel] = useState(especies[0]?.speciesId)
  const m = indice.pesos.get(sel ?? -1)
  const max = m ? Math.max(...m.values()) : 1
  const total = m ? [...m.values()].reduce((s, v) => s + v, 0) : 0
  const calor = CASAS.map((c) => (m?.get(c.casa) ?? 0) / max)
  const porFileira = [0, 1, 2, 3, 4].map((f) => CASAS.filter((c) => c.fileira === f).reduce((s, c) => s + (m?.get(c.casa) ?? 0), 0))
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
          Visto {total}× nos times do top · alcance {indice.alcanceDe(sel ?? -1)} · por fileira (frente→fundo):{' '}
          {porFileira.map((n) => `${total ? Math.round((n / total) * 100) : 0}%`).join(' / ')}
        </p>
        <Tabuleiro calor={calor} />
      </div>
    </div>
  )
}

function MontarTime({ indice, todos, tier }: { indice: Indice; todos: MetaJogador[]; tier: { tier: string; itens: TierItem[] }[] }) {
  const [time, setTime] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('vigia-time') ?? '[]')
    } catch {
      return []
    }
  })
  const [busca, setBusca] = useState('')
  useEffect(() => localStorage.setItem('vigia-time', JSON.stringify(time)), [time])

  const tierDe = useMemo(() => {
    const m = new Map<number, string>()
    for (const t of tier) for (const i of t.itens) m.set(i.speciesId, t.tier)
    return m
  }, [tier])

  // Catálogo: tudo que aparece no top + tier list.
  const catalogo = useMemo(() => {
    const m = new Map<number, { speciesId: number; nome: string; looktype: number; usos: number }>()
    for (const p of indice.info.values()) m.set(p.speciesId, { speciesId: p.speciesId, nome: p.nome, looktype: p.looktype, usos: p.usos })
    for (const t of tier) for (const i of t.itens) if (!m.has(i.speciesId)) m.set(i.speciesId, { speciesId: i.speciesId, nome: i.nome, looktype: i.looktype, usos: 0 })
    return [...m.values()].sort((a, b) => b.usos - a.usos)
  }, [indice, tier])

  const filtrados = catalogo.filter((e) => !time.includes(e.speciesId) && e.nome.toLowerCase().includes(busca.toLowerCase())).slice(0, 60)
  const doTime = time.map((id) => catalogo.find((e) => e.speciesId === id)).filter((x): x is NonNullable<typeof x> => !!x)

  const sugestoes: Sugestao[] = useMemo(
    () => sugerirPosicoes(doTime.map((e) => ({ speciesId: e.speciesId, alcance: indice.alcanceDe(e.speciesId) })), indice.est),
    [time, indice],
  )

  // Times do top mais parecidos com o seu.
  const parecidos = useMemo(() => {
    if (!time.length) return []
    return todos
      .map((j) => ({ j, comuns: j.pks.filter((p) => time.includes(p.speciesId)).length }))
      .filter((x) => x.comuns > 0)
      .sort((a, b) => b.comuns - a.comuns || a.j.pos - b.j.pos)
      .slice(0, 5)
  }, [time, todos])

  const add = (id: number) => time.length < MAX_NO_TABULEIRO && setTime([...time, id])

  return (
    <div className="duas-colunas">
      <div>
        <h2>
          Seu time ({time.length}/{MAX_NO_TABULEIRO})
        </h2>
        <div className="time-atual">
          {doTime.map((e) => (
            <button key={e.speciesId} className="chip" onClick={() => setTime(time.filter((x) => x !== e.speciesId))} title="Tirar do time">
              <Sprite looktype={e.looktype} speciesId={e.speciesId} tam={28} /> {e.nome} ✕
            </button>
          ))}
          {!time.length && <span className="dica">Escolha até 5 Pokémon abaixo.</span>}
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
        <h2>Posições sugeridas</h2>
        <p className="dica">Segue o padrão dos times do top (fileira pelo alcance e pelo histórico da espécie; dentro da fileira, o centro). Os próprios top players variam: a fileira bate com a deles em ~54% dos casos e fica entre as 2 mais prováveis em ~76%.</p>
        <Tabuleiro
          pecas={sugestoes.map((s) => {
            const e = catalogo.find((x) => x.speciesId === s.speciesId)!
            return { casa: s.casa, pk: e, rotulo: s.fonte === 'meta' ? `${Math.round(s.confianca * 100)}%` : 'padrão' }
          })}
        />
        <ul className="explicacao">
          {sugestoes.map((s) => {
            const e = catalogo.find((x) => x.speciesId === s.speciesId)!
            const c = CASAS[s.casa]
            return (
              <li key={s.speciesId}>
                <b>{e.nome}</b>: casa {s.casa}, fileira {c.fileira + 1} · alcance {indice.alcanceDe(s.speciesId)} ·{' '}
                {s.fonte === 'meta'
                  ? `fileira ${c.fileira + 1} em ~${Math.round(s.confianca * 100)}% dos times do top (frente→fundo: ${s.porFileira.map((v) => Math.round(v * 100) + '%').join(' / ')})`
                  : 'sem dados no top; posição pelo alcance (corpo a corpo na frente, alcance longo no fundo)'}
              </li>
            )
          })}
        </ul>
        {parecidos.length > 0 && (
          <>
            <h2>Times do top parecidos com o seu</h2>
            <ul className="lista-jogadores compacta">
              {parecidos.map(({ j, comuns }) => (
                <li key={j.nick}>
                  <b>#{j.pos}</b> {j.nick} <small>{comuns} em comum</small>
                  <span className="mini-sprites">
                    {j.pks.map((p) => (
                      <span key={p.speciesId + '-' + p.casa} className={time.includes(p.speciesId) ? 'comum' : ''}>
                        <Sprite looktype={p.looktype} speciesId={p.speciesId} tam={22} />
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
