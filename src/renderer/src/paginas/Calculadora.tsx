import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, Calculator, ClipboardPaste, Download, RefreshCw, Sparkles, Swords, Trophy, X, Zap } from 'lucide-react'
import {
    BONUS_POTENCIA_PCT,
    distribuirIvTotal,
    elegivelMercado,
    liquidoAposTaxa,
    melhorMoedaVenda,
    nivelNoGinasio,
    STATS_ORDEM,
    taxaMercadoPct,
    TIPOS_POKEMON,
} from '@shared/calculadora'
import type {
    AvaliacaoMercado,
    CalcEntradaPk,
    CalcEspecieResumo,
    CalcPrecoModelo,
    CalcResultadoComparacao,
    CalcSimulacao,
    CalcStatusMotor,
    MeuPokemon,
    MoedaMercado,
    StatsSeis,
} from '@shared/types'
import { api } from '../api'
import { Sprite } from './PvP'

const fmtNum = (n?: number | null) => (n != null && Number.isFinite(n) ? Math.round(n).toLocaleString('pt-BR') : '—')
const fmtCurto = (n?: number | null) => {
    if (n == null || !Number.isFinite(n)) return '—'
    return Math.abs(n) >= 100_000
        ? new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
        : Math.round(n).toLocaleString('pt-BR')
}
const fmtMoeda = (n: number | null | undefined, moeda: MoedaMercado) =>
    n != null && Number.isFinite(n) ? `${moeda === 'gold' ? fmtCurto(n) : fmtNum(n)} ${moeda === 'orb' ? '💎' : '🪙'}` : '—'
const fmtData = (t?: number) =>
    t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const fmtPctDiff = (a: number, b: number) => {
    if (!b) return ''
    const pct = Math.round(((a - b) / b) * 100)
    return pct > 0 ? `+${pct}%` : `${pct}%`
}

const IV_PADRAO: StatsSeis = { hp: 20, atk: 20, def: 20, spAtk: 20, spDef: 20, speed: 20 }
const REF_ZERO: StatsSeis = { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 }
const NIVEIS_RAPIDOS = [150, 500, 1000, 2000, 3000]

function extrairIvs(raw?: Record<string, number>): StatsSeis | null {
    if (!raw) return null
    const ler = (...chaves: string[]) => {
        for (const k of chaves) {
            const v = raw[k]
            if (typeof v === 'number' && Number.isFinite(v)) return v
        }
        return undefined
    }
    const hp = ler('hp', 'HP')
    const atk = ler('atk', 'attack', 'Atk', 'ATK')
    const def = ler('def', 'defense', 'Def', 'DEF')
    const spAtk = ler('spAtk', 'spa', 'spatk', 'SpAtk', 'sp_atk')
    const spDef = ler('spDef', 'spd', 'spdef', 'SpDef', 'sp_def')
    const speed = ler('speed', 'spe', 'Speed', 'SPE')
    if ([hp, atk, def, spAtk, spDef, speed].every((v) => v === undefined)) return null
    return { hp: hp ?? 1, atk: atk ?? 1, def: def ?? 1, spAtk: spAtk ?? 1, spDef: spDef ?? 1, speed: speed ?? 1 }
}

const somaSeis = (s: StatsSeis) => s.hp + s.atk + s.def + s.spAtk + s.spDef + s.speed

// ==================================================================== Sub-aba: Comparar Pokémon (Nv. 2000 + Mega)

interface EstadoLado {
    speciesId: number | null
    nome: string
    quality: number
    potencia: number
    shiny: boolean
    ivs: StatsSeis
    refino: StatsSeis
    tmElemental: string | null
    tmFisico: boolean
    tmAoe: boolean
    formaId: number | null
    fichaTexto: string
    feedback: string
}

const criarLadoVazio = (): EstadoLado => ({
    speciesId: null,
    nome: '',
    quality: 1.5,
    potencia: 1,
    shiny: false,
    ivs: { ...IV_PADRAO },
    refino: { ...REF_ZERO },
    tmElemental: null,
    tmFisico: false,
    tmAoe: false,
    formaId: null,
    fichaTexto: '',
    feedback: '',
})

async function simularLadoIsolado(lado: EstadoLado, nivel: number, aplicarMega: boolean): Promise<{ sim: CalcSimulacao; formas: CalcEspecieResumo[] } | null> {
    if (!lado.speciesId) return null
    const basePk: CalcEntradaPk = {
        speciesId: lado.speciesId,
        level: nivel,
        potencia: lado.potencia,
        quality: lado.quality,
        shiny: lado.shiny,
        ivs: lado.ivs,
        refino: lado.refino,
        tmElemental: lado.tmElemental,
        tmFisico: lado.tmFisico,
        tmAoe: lado.tmAoe,
    }
    const simBase = await api.calcSimular(basePk)
    if (simBase.erro) return null

    const formas: CalcEspecieResumo[] = simBase.formas.map((f) => ({
        speciesId: f.speciesId,
        nome: f.nome,
        tipos: f.tipos,
        looktype: f.looktype,
        lookShiny: f.lookShiny,
        mega: f.mega,
    }))

    let alvoId = lado.speciesId
    if (lado.formaId && formas.some((f) => f.speciesId === lado.formaId)) {
        alvoId = lado.formaId
    } else if (aplicarMega) {
        const melhorMega = [...simBase.formas].filter((f) => f.mega).sort((a, b) => b.pvp - a.pvp)[0]
        if (melhorMega) alvoId = melhorMega.speciesId
    }

    if (alvoId === simBase.speciesId) return { sim: simBase, formas }
    const simFinal = await api.calcSimular({ ...basePk, speciesId: alvoId })
    return simFinal.erro ? { sim: simBase, formas } : { sim: simFinal, formas }
}

function PainelLado({
    titulo,
    lado,
    onChange,
    especies,
    meus,
    sim,
    formas,
    preco,
    vencedor,
    pctVitoria,
    nivelComp,
}: {
    titulo: string
    lado: EstadoLado
    onChange: (novo: EstadoLado) => void
    especies: CalcEspecieResumo[]
    meus: MeuPokemon[]
    sim: CalcSimulacao | null
    formas: CalcEspecieResumo[]
    preco: CalcPrecoModelo | null
    vencedor: boolean
    pctVitoria?: number
    nivelComp: number
}) {
    const aplicarFicha = async (texto: string) => {
        onChange({ ...lado, fichaTexto: texto, feedback: '' })
        if (!texto.trim()) return
        const f = await api.calcLerFicha(texto).catch(() => null)
        if (!f) {
            onChange({ ...lado, fichaTexto: texto, feedback: 'Formato não reconhecido. Use o botão "Copiar p/ ChatGPT" da ficha no jogo.' })
            return
        }
        const ivs: StatsSeis = {
            hp: f.ivs.hp ?? lado.ivs.hp,
            atk: f.ivs.atk ?? lado.ivs.atk,
            def: f.ivs.def ?? lado.ivs.def,
            spAtk: f.ivs.spAtk ?? lado.ivs.spAtk,
            spDef: f.ivs.spDef ?? lado.ivs.spDef,
            speed: f.ivs.speed ?? lado.ivs.speed,
        }
        onChange({
            ...lado,
            fichaTexto: texto,
            speciesId: f.speciesId ?? lado.speciesId,
            nome: f.nome ?? lado.nome,
            quality: f.quality ?? lado.quality,
            potencia: f.potencia ?? lado.potencia,
            shiny: f.shiny,
            ivs,
            refino: f.refino,
            tmElemental: f.tmElemental,
            tmFisico: f.tmFisico,
            tmAoe: f.tmAoe,
            formaId: null,
            feedback: `Ficha importada: ${f.nome ?? 'OK'}.`,
        })
    }

    const colar = async () => {
        try {
            const txt = await navigator.clipboard.readText()
            if (txt) await aplicarFicha(txt)
            else onChange({ ...lado, feedback: 'Área de transferência vazia.' })
        } catch {
            onChange({ ...lado, feedback: 'Clique na caixa abaixo e aperte Ctrl+V.' })
        }
    }

    const escolherMeu = (idxStr: string) => {
        const p = meus[Number(idxStr)]
        if (!p) return
        const esp = especies.find((e) => (p.speciesId ? e.speciesId === p.speciesId : e.nome.toLowerCase() === p.nome.toLowerCase()))
        const sid = esp?.speciesId ?? p.speciesId ?? null
        if (!sid) return
        onChange({
            ...lado,
            speciesId: sid,
            nome: esp?.nome ?? p.nome,
            quality: p.quality ?? 1.5,
            potencia: p.potencia ?? 1,
            shiny: !!p.shiny,
            ivs: extrairIvs(p.ivs) ?? distribuirIvTotal(p.ivTotal ?? 120),
            refino: { ...REF_ZERO },
            tmElemental: p.tmElemental ?? null,
            tmAoe: !!p.tmAoe,
            formaId: null,
            fichaTexto: '',
            feedback: `Importado de ${p.conta}.`,
        })
    }

    const trocarNome = (txt: string) => {
        const match = especies.find((e) => e.nome.toLowerCase() === txt.trim().toLowerCase())
        onChange({
            ...lado,
            nome: txt,
            speciesId: match ? match.speciesId : txt.trim() === '' ? null : lado.speciesId,
            formaId: null,
        })
    }

    // Estado vazio: deixa o "Colar ficha" totalmente em evidência.
    if (!lado.speciesId) {
        return (
            <section className="cartao calc-comp-card calc-comp-vazio">
                <div className="calc-comp-topo">
                    <div>
                        <small className="t3">{titulo}</small>
                        <h2 style={{ margin: 0 }}>Nenhum Pokémon selecionado</h2>
                    </div>
                </div>

                <div className="calc-colar-destaque">
                    <button className="primario calc-btn-colar-grande" onClick={() => void colar()}>
                        <ClipboardPaste size={17} /> Colar ficha do {titulo}
                    </button>
                    <textarea
                        rows={4}
                        placeholder={`Ou clique aqui e aperte Ctrl+V com a ficha do botão "Copiar p/ ChatGPT" do jogo…`}
                        value={lado.fichaTexto}
                        onChange={(e) => void aplicarFicha(e.target.value)}
                    />
                    {lado.feedback && <small className="dica" style={{ margin: 0 }}>{lado.feedback}</small>}
                </div>

                <div className="calc-comp-ou">
                    <span>ou escolha manualmente</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {meus.length > 0 && (
                        <select
                            defaultValue=""
                            onChange={(e) => {
                                escolherMeu(e.target.value)
                                e.target.value = ''
                            }}
                        >
                            <option value="">Puxar das minhas contas…</option>
                            {meus.slice(0, 80).map((p, i) => (
                                <option key={`${p.conta}-${p.id ?? i}`} value={i}>
                                    {p.nome}
                                    {p.shiny ? ' ✨' : ''} (Nv {p.level ?? '?'} · Q {p.quality?.toFixed(2) ?? '?'} · P{p.potencia ?? 1}) — {p.conta}
                                </option>
                            ))}
                        </select>
                    )}
                    <input
                        list="calc-especies-dl"
                        placeholder="Digite o nome da espécie (ex.: Charizard, Blaziken…)"
                        value={lado.nome}
                        onChange={(e) => trocarNome(e.target.value)}
                    />
                </div>
            </section>
        )
    }

    const look = lado.shiny ? (sim?.lookShiny ?? sim?.looktype) : sim?.looktype

    return (
        <section className={`cartao calc-comp-card ${vencedor ? 'vencedor' : ''}`}>
            <div className="calc-comp-topo">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {sim && <Sprite looktype={look ?? undefined} speciesId={sim.speciesId} tam={42} />}
                    <div>
                        <small className="t3">{titulo}</small>
                        <h2 style={{ margin: 0 }}>
                            {sim?.nome || lado.nome}
                            {lado.shiny && ' ✨'}
                        </h2>
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {vencedor && (
                        <span className="estado e-ok">
                            <Trophy size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                            Mais forte no PvP
                        </span>
                    )}
                    <button
                        className="icone"
                        title={`Limpar ${titulo}`}
                        onClick={() => onChange(criarLadoVazio())}
                    >
                        <X size={15} />
                    </button>
                </div>
            </div>

            {/* Poder de PvP real (ginasios.mjs) + Score PvP (0-1000) */}
            <div className="calc-pvp-destaque num">
                <div>
                    <span>
                        <Swords size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                        Poder PvP oficial (Nv. {nivelComp}
                        {sim?.mega ? ' · Mega' : ''})
                    </span>
                    <strong>{fmtNum(sim?.pvp)}</strong>
                </div>
                <div className="calc-pvp-sub">
                    <small>
                        Score PvP: <b>{sim?.score.pvp ?? '—'}/1000</b>
                    </small>
                    <small>
                        Nota: <b>{sim?.nota != null ? sim.nota.toFixed(3) : '—'}</b>
                    </small>
                    <small>
                        Alcance: <b>{sim?.alcance === 1 ? '1 🗡️' : `${sim?.alcance ?? 1} 🏹`}</b>
                    </small>
                    {pctVitoria != null && (
                        <small>
                            Duelo 1v1: <b>{Math.round(pctVitoria * 100)}%</b>
                        </small>
                    )}
                </div>
            </div>

            {/* Seletor de forma / Mega (útil quando tem Mega X e Mega Y) */}
            {formas.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                    <small className="t2">Forma:</small>
                    <div className="segmentos">
                        {formas.map((f) => (
                            <button
                                key={f.speciesId}
                                className={sim?.speciesId === f.speciesId ? 'ativo' : ''}
                                onClick={() => onChange({ ...lado, formaId: f.speciesId })}
                            >
                                {f.mega && <Zap size={11} style={{ verticalAlign: -1, marginRight: 2 }} />}
                                {f.nome}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {/* Ação rápida em destaque para substituir a ficha */}
            <div className="calc-colar-compacto">
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button className="primario" style={{ padding: '5px 11px', fontSize: 12.5 }} onClick={() => void colar()}>
                        <ClipboardPaste size={14} /> Colar outra ficha
                    </button>
                    {meus.length > 0 && (
                        <select
                            defaultValue=""
                            onChange={(e) => {
                                escolherMeu(e.target.value)
                                e.target.value = ''
                            }}
                            style={{ flex: 1, minWidth: 140, padding: '5px 8px', fontSize: 12 }}
                        >
                            <option value="">Trocar por Pokémon da conta…</option>
                            {meus.slice(0, 80).map((p, i) => (
                                <option key={`${p.conta}-${p.id ?? i}`} value={i}>
                                    {p.nome}
                                    {p.shiny ? ' ✨' : ''} (Nv {p.level ?? '?'} · Q {p.quality?.toFixed(2) ?? '?'} · P{p.potencia ?? 1}) — {p.conta}
                                </option>
                            ))}
                        </select>
                    )}
                </div>
                <textarea
                    rows={2}
                    placeholder="Ou cole aqui com Ctrl+V para substituir este Pokémon…"
                    value={lado.fichaTexto}
                    onChange={(e) => void aplicarFicha(e.target.value)}
                />
                {lado.feedback && <small className="dica" style={{ margin: 0 }}>{lado.feedback}</small>}
            </div>

            <label className="campo" style={{ marginTop: 8 }}>
                <span>Espécie</span>
                <input list="calc-especies-dl" value={lado.nome} onChange={(e) => trocarNome(e.target.value)} />
            </label>

            <div className="calc-grid-3">
                <label className="campo">
                    <span>Qualidade</span>
                    <input
                        type="number"
                        min={0.8}
                        max={1.8}
                        step={0.001}
                        value={lado.quality}
                        onChange={(e) => onChange({ ...lado, quality: Math.max(0.8, Math.min(1.8, Number(e.target.value) || 0.8)) })}
                    />
                </label>
                <label className="campo">
                    <span>Potência</span>
                    <select value={lado.potencia} onChange={(e) => onChange({ ...lado, potencia: Number(e.target.value) })} style={{ width: '100%' }}>
                        {[1, 2, 3, 4, 5].map((p) => (
                            <option key={p} value={p}>
                                P{p} (+{BONUS_POTENCIA_PCT[p]}%)
                            </option>
                        ))}
                    </select>
                </label>
                <label className="campo">
                    <span>IV Total ({somaSeis(lado.ivs)}/192)</span>
                    <input
                        type="number"
                        min={6}
                        max={192}
                        value={somaSeis(lado.ivs)}
                        onChange={(e) => onChange({ ...lado, ivs: distribuirIvTotal(Number(e.target.value) || 6) })}
                    />
                </label>
            </div>

            <div className="calc-grid-3" style={{ alignItems: 'center' }}>
                <label className="campo">
                    <span>Z-Move (TM)</span>
                    <select
                        value={lado.tmElemental ?? ''}
                        onChange={(e) => onChange({ ...lado, tmElemental: e.target.value || null })}
                        style={{ width: '100%' }}
                    >
                        <option value="">Sem TM</option>
                        {TIPOS_POKEMON.map((t) => (
                            <option key={t} value={t}>
                                {t}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="chave" style={{ marginTop: 14 }}>
                    <input type="checkbox" checked={lado.tmFisico} onChange={(e) => onChange({ ...lado, tmFisico: e.target.checked })} />
                    <i />
                    <span>TM Físico</span>
                </label>
                <label className="chave" style={{ marginTop: 14 }}>
                    <input type="checkbox" checked={lado.shiny} onChange={(e) => onChange({ ...lado, shiny: e.target.checked })} />
                    <i />
                    <span>Shiny ✨</span>
                </label>
            </div>

            {preco && !preco.erro && (
                <div className="calc-comp-preco num">
                    <span>Preço justo (Nv. {nivelComp}):</span>
                    <b>{fmtMoeda(preco.gemas?.justo, 'orb')}</b>
                    {!lado.shiny && preco.coins?.justo && (
                        <>
                            <span className="t3">·</span>
                            <b>{fmtMoeda(preco.coins.justo, 'gold')}</b>
                        </>
                    )}
                </div>
            )}
        </section>
    )
}

function ComparadorPokemons({ especies, meus }: { especies: CalcEspecieResumo[]; meus: MeuPokemon[] }) {
    const [nivelComp, setNivelComp] = useState(2000)
    const [aplicarMega, setAplicarMega] = useState(true)
    const [ladoA, setLadoA] = useState<EstadoLado>(() => criarLadoVazio())
    const [ladoB, setLadoB] = useState<EstadoLado>(() => criarLadoVazio())
    const [comp, setComp] = useState<CalcResultadoComparacao | null>(null)
    const [previaA, setPreviaA] = useState<{ sim: CalcSimulacao; formas: CalcEspecieResumo[] } | null>(null)
    const [previaB, setPreviaB] = useState<{ sim: CalcSimulacao; formas: CalcEspecieResumo[] } | null>(null)
    const [precoA, setPrecoA] = useState<CalcPrecoModelo | null>(null)
    const [precoB, setPrecoB] = useState<CalcPrecoModelo | null>(null)

    useEffect(() => {
        let cancelado = false
        const t = setTimeout(() => {
            const temA = !!ladoA.speciesId
            const temB = !!ladoB.speciesId

            if (!temA && !temB) {
                setComp(null)
                setPreviaA(null)
                setPreviaB(null)
                setPrecoA(null)
                setPrecoB(null)
                return
            }

            if (temA && temB) {
                void api
                    .calcComparar({
                        a: {
                            speciesId: ladoA.speciesId!,
                            level: nivelComp,
                            potencia: ladoA.potencia,
                            quality: ladoA.quality,
                            shiny: ladoA.shiny,
                            ivs: ladoA.ivs,
                            refino: ladoA.refino,
                            tmElemental: ladoA.tmElemental,
                            tmFisico: ladoA.tmFisico,
                            tmAoe: ladoA.tmAoe,
                        },
                        b: {
                            speciesId: ladoB.speciesId!,
                            level: nivelComp,
                            potencia: ladoB.potencia,
                            quality: ladoB.quality,
                            shiny: ladoB.shiny,
                            ivs: ladoB.ivs,
                            refino: ladoB.refino,
                            tmElemental: ladoB.tmElemental,
                            tmFisico: ladoB.tmFisico,
                            tmAoe: ladoB.tmAoe,
                        },
                        nivel: nivelComp,
                        aplicarMega,
                        formaIdA: ladoA.formaId,
                        formaIdB: ladoB.formaId,
                    })
                    .then((res) => {
                        if (cancelado) return
                        setComp(res)
                        setPreviaA(null)
                        setPreviaB(null)
                        void api
                            .calcPreco({
                                speciesId: res.a.speciesId,
                                level: nivelComp,
                                potencia: ladoA.potencia,
                                quality: ladoA.quality,
                                shiny: ladoA.shiny,
                                ivs: ladoA.ivs,
                                refino: ladoA.refino,
                                tmElemental: ladoA.tmElemental,
                                tmFisico: ladoA.tmFisico,
                                tmAoe: ladoA.tmAoe,
                                origem: ladoA.speciesId,
                            })
                            .then((p) => !cancelado && setPrecoA(p))
                        void api
                            .calcPreco({
                                speciesId: res.b.speciesId,
                                level: nivelComp,
                                potencia: ladoB.potencia,
                                quality: ladoB.quality,
                                shiny: ladoB.shiny,
                                ivs: ladoB.ivs,
                                refino: ladoB.refino,
                                tmElemental: ladoB.tmElemental,
                                tmFisico: ladoB.tmFisico,
                                tmAoe: ladoB.tmAoe,
                                origem: ladoB.speciesId,
                            })
                            .then((p) => !cancelado && setPrecoB(p))
                    })
                return
            }

            // Apenas um dos lados preenchido: já calcula a prévia daquele Pokémon enquanto o outro não é colado.
            setComp(null)
            if (temA) {
                setPreviaB(null)
                setPrecoB(null)
                void simularLadoIsolado(ladoA, nivelComp, aplicarMega).then((r) => {
                    if (cancelado) return
                    setPreviaA(r)
                    if (r) {
                        void api
                            .calcPreco({
                                speciesId: r.sim.speciesId,
                                level: nivelComp,
                                potencia: ladoA.potencia,
                                quality: ladoA.quality,
                                shiny: ladoA.shiny,
                                ivs: ladoA.ivs,
                                refino: ladoA.refino,
                                tmElemental: ladoA.tmElemental,
                                tmFisico: ladoA.tmFisico,
                                tmAoe: ladoA.tmAoe,
                                origem: ladoA.speciesId,
                            })
                            .then((p) => !cancelado && setPrecoA(p))
                    }
                })
            } else {
                setPreviaA(null)
                setPrecoA(null)
                void simularLadoIsolado(ladoB, nivelComp, aplicarMega).then((r) => {
                    if (cancelado) return
                    setPreviaB(r)
                    if (r) {
                        void api
                            .calcPreco({
                                speciesId: r.sim.speciesId,
                                level: nivelComp,
                                potencia: ladoB.potencia,
                                quality: ladoB.quality,
                                shiny: ladoB.shiny,
                                ivs: ladoB.ivs,
                                refino: ladoB.refino,
                                tmElemental: ladoB.tmElemental,
                                tmFisico: ladoB.tmFisico,
                                tmAoe: ladoB.tmAoe,
                                origem: ladoB.speciesId,
                            })
                            .then((p) => !cancelado && setPrecoB(p))
                    }
                })
            }
        }, 150)
        return () => {
            cancelado = true
            clearTimeout(t)
        }
    }, [ladoA, ladoB, nivelComp, aplicarMega])

    const diffPvp = comp ? comp.a.pvp - comp.b.pvp : 0
    const vencedorA = !!comp && diffPvp > 0
    const vencedorB = !!comp && diffPvp < 0

    return (
        <div>
            <section className="cartao" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>Nível de comparação:</strong>
                    <input
                        type="number"
                        min={1}
                        max={10000}
                        value={nivelComp}
                        onChange={(e) => setNivelComp(Math.max(1, Number(e.target.value) || 2000))}
                        style={{ width: 92 }}
                    />
                    <div className="segmentos">
                        {[150, 1000, 2000, 3000].map((lv) => (
                            <button key={lv} className={nivelComp === lv ? 'ativo' : ''} onClick={() => setNivelComp(lv)}>
                                {lv}
                            </button>
                        ))}
                    </div>
                </div>
                <label className="chave">
                    <input
                        type="checkbox"
                        checked={aplicarMega}
                        onChange={(e) => {
                            setAplicarMega(e.target.checked)
                            setLadoA((x) => ({ ...x, formaId: null }))
                            setLadoB((x) => ({ ...x, formaId: null }))
                        }}
                    />
                    <i />
                    <span>
                        <Zap size={13} style={{ verticalAlign: -2 }} /> Aplicar Mega automaticamente (caso tenha)
                    </span>
                </label>
                <span className="espaco" />
                {(ladoA.speciesId || ladoB.speciesId) && (
                    <button
                        className="fantasma"
                        style={{ padding: '4px 10px', fontSize: 12.5 }}
                        onClick={() => {
                            setLadoA(criarLadoVazio())
                            setLadoB(criarLadoVazio())
                        }}
                    >
                        <X size={13} /> Limpar ambos
                    </button>
                )}
                <small className="dica" style={{ margin: 0 }}>
                    Nível no PvP: <b>{comp?.nivelPvp ?? nivelNoGinasio(nivelComp)}</b>
                </small>
            </section>

            {comp && (
                <section className="cartao calc-veredito num">
                    {diffPvp === 0 ? (
                        <span>
                            Empate em Poder de PvP: <b>{fmtNum(comp.a.pvp)}</b>
                        </span>
                    ) : (
                        <span>
                            <Trophy size={16} style={{ verticalAlign: -3, marginRight: 6, color: 'var(--ok)' }} />
                            <b>{vencedorA ? comp.a.nome : comp.b.nome}</b> tem mais Poder PvP (Nv. {nivelComp}):{' '}
                            <b>{fmtNum(Math.max(comp.a.pvp, comp.b.pvp))}</b> vs <b>{fmtNum(Math.min(comp.a.pvp, comp.b.pvp))}</b> (
                            <b style={{ color: 'var(--ok)' }}>
                                +{fmtNum(Math.abs(diffPvp))} / {fmtPctDiff(Math.max(comp.a.pvp, comp.b.pvp), Math.min(comp.a.pvp, comp.b.pvp))}
                            </b>
                            )
                            {comp.duelo && (
                                <>
                                    {' · '}Duelo direto 1v1: <b>{Math.round(comp.duelo.pctA * 100)}%</b> vs <b>{Math.round(comp.duelo.pctB * 100)}%</b>
                                </>
                            )}
                        </span>
                    )}
                </section>
            )}

            <div className="duas" style={{ alignItems: 'start' }}>
                <PainelLado
                    titulo="Pokémon A"
                    lado={ladoA}
                    onChange={setLadoA}
                    especies={especies}
                    meus={meus}
                    sim={comp?.a ?? previaA?.sim ?? null}
                    formas={comp?.formasA ?? previaA?.formas ?? []}
                    preco={precoA}
                    vencedor={vencedorA}
                    pctVitoria={comp?.duelo?.pctA}
                    nivelComp={nivelComp}
                />
                <PainelLado
                    titulo="Pokémon B"
                    lado={ladoB}
                    onChange={setLadoB}
                    especies={especies}
                    meus={meus}
                    sim={comp?.b ?? previaB?.sim ?? null}
                    formas={comp?.formasB ?? previaB?.formas ?? []}
                    preco={precoB}
                    vencedor={vencedorB}
                    pctVitoria={comp?.duelo?.pctB}
                    nivelComp={nivelComp}
                />
            </div>

            {comp && (
                <section className="cartao" style={{ marginTop: 14 }}>
                    <h2>Comparação detalhada no PvP (Nv. {nivelComp} → efetivo {comp.nivelPvp})</h2>
                    <table className="tabela">
                        <thead>
                            <tr>
                                <th>Métrica</th>
                                <th>{comp.a.nome}</th>
                                <th>Diferença (A vs B)</th>
                                <th>{comp.b.nome}</th>
                            </tr>
                        </thead>
                        <tbody className="num">
                            <tr>
                                <td>
                                    <b>Poder PvP (Ginásio)</b>
                                </td>
                                <td className={vencedorA ? 'calc-win' : ''}>
                                    <b>{fmtNum(comp.a.pvp)}</b>
                                </td>
                                <td>{diffPvp === 0 ? 'Empate' : `${diffPvp > 0 ? '+' : ''}${fmtNum(diffPvp)} (${fmtPctDiff(comp.a.pvp, comp.b.pvp)})`}</td>
                                <td className={vencedorB ? 'calc-win' : ''}>
                                    <b>{fmtNum(comp.b.pvp)}</b>
                                </td>
                            </tr>
                            <tr>
                                <td>Score PvP (meta 0–1000)</td>
                                <td className={(comp.a.score.pvp ?? 0) > (comp.b.score.pvp ?? 0) ? 'calc-win' : ''}>{comp.a.score.pvp ?? '—'}</td>
                                <td className="t3">{comp.a.score.pvp != null && comp.b.score.pvp != null ? comp.a.score.pvp - comp.b.score.pvp : '—'}</td>
                                <td className={(comp.b.score.pvp ?? 0) > (comp.a.score.pvp ?? 0) ? 'calc-win' : ''}>{comp.b.score.pvp ?? '—'}</td>
                            </tr>
                            <tr>
                                <td>Melhor golpe PvP</td>
                                <td>{comp.a.golpe?.nome ?? '—'}</td>
                                <td className="t3">
                                    {comp.duelo?.efA != null && comp.duelo?.efB != null ? `Efetiv.: ${comp.duelo.efA}× vs ${comp.duelo.efB}×` : '—'}
                                </td>
                                <td>{comp.b.golpe?.nome ?? '—'}</td>
                            </tr>
                            {STATS_ORDEM.map(([k, rot]) => {
                                const va = comp.a.statsPvp[k]
                                const vb = comp.b.statsPvp[k]
                                return (
                                    <tr key={k}>
                                        <td>{rot} (PvP)</td>
                                        <td className={va > vb ? 'calc-win' : ''}>{fmtNum(va)}</td>
                                        <td>{fmtPctDiff(va, vb)}</td>
                                        <td className={vb > va ? 'calc-win' : ''}>{fmtNum(vb)}</td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </section>
            )}
        </div>
    )
}

// ==================================================================== Página principal da Calculadora

export function Calculadora() {
    const [subAba, setSubAba] = useState<'avaliar' | 'comparar'>('avaliar')
    const [motor, setMotor] = useState<CalcStatusMotor>({ pronto: false, versaoJogo: null, atualizadoEm: null, especies: 0 })
    const [especies, setEspecies] = useState<CalcEspecieResumo[]>([])
    const [meus, setMeus] = useState<MeuPokemon[]>([])
    const [carregando, setCarregando] = useState(true)
    const [versaoMercado, setVersaoMercado] = useState(0)
    const [statusHistorico, setStatusHistorico] = useState('')
    const [buscandoHistorico, setBuscandoHistorico] = useState(false)

    // Colar ficha
    const [fichaTexto, setFichaTexto] = useState('')
    const [feedbackFicha, setFeedbackFicha] = useState('')

    // Filtros "Meus Pokémon"
    const [contaFiltro, setContaFiltro] = useState('todas')
    const [buscaMeus, setBuscaMeus] = useState('')
    const [pkSelecionado, setPkSelecionado] = useState<MeuPokemon | null>(null)

    // Estado do Pokémon em avaliação
    const [speciesId, setSpeciesId] = useState<number>(6)
    const [nomeInput, setNomeInput] = useState('Charizard')
    const [formaAtivaId, setFormaAtivaId] = useState<number | null>(null)
    const [levelOriginal, setLevelOriginal] = useState<number | null>(null)
    const [level, setLevel] = useState(100)
    const [quality, setQuality] = useState(1.5)
    const [potencia, setPotencia] = useState(1)
    const [shiny, setShiny] = useState(false)
    const [ivs, setIvs] = useState<StatsSeis>(IV_PADRAO)
    const [refino, setRefino] = useState<StatsSeis>({ ...REF_ZERO })
    const [tmElemental, setTmElemental] = useState<string | null>(null)
    const [tmFisico, setTmFisico] = useState(false)
    const [tmAoe, setTmAoe] = useState(false)
    const [mostrarIvsRefino, setMostrarIvsRefino] = useState(false)

    // Resultados oficiais (motor + preço do modelo + vendas observadas localmente)
    const [sim, setSim] = useState<CalcSimulacao | null>(null)
    const [precoModelo, setPrecoModelo] = useState<CalcPrecoModelo | null>(null)
    const [avalLocal, setAvalLocal] = useState<AvaliacaoMercado | null>(null)
    const [abaComp, setAbaComp] = useState<MoedaMercado>('orb')
    const [precoTeste, setPrecoTeste] = useState('')
    const [moedaTeste, setMoedaTeste] = useState<MoedaMercado>('orb')

    const iniciarMotor = useCallback(async (forcar = false) => {
        setCarregando(true)
        const st = await api.calcCarregar(forcar).catch((e) => ({
            pronto: false,
            versaoJogo: null,
            atualizadoEm: null,
            especies: 0,
            erro: String(e),
        }))
        setMotor(st)
        if (st.pronto) {
            const [esps, m] = await Promise.all([api.calcEspecies().catch(() => []), api.obterMeusPokemons().catch(() => [])])
            setEspecies(esps)
            setMeus(m)
        }
        setCarregando(false)
    }, [])

    useEffect(() => {
        void iniciarMotor(false)
        return api.aoMercadoAtualizado(() => setVersaoMercado((v) => v + 1))
    }, [iniciarMotor])

    const selecionarMeu = useCallback(
        (p: MeuPokemon) => {
            const esp = especies.find((e) => (p.speciesId ? e.speciesId === p.speciesId : e.nome.toLowerCase() === p.nome.toLowerCase()))
            setPkSelecionado(p)
            setSpeciesId(esp?.speciesId ?? p.speciesId ?? 6)
            setNomeInput(esp?.nome ?? p.nome)
            setFormaAtivaId(null)
            const lv = p.level ?? 100
            setLevelOriginal(lv)
            setLevel(lv)
            setQuality(p.quality ?? 1.5)
            setPotencia(p.potencia ?? 1)
            setShiny(!!p.shiny)
            setIvs(extrairIvs(p.ivs) ?? distribuirIvTotal(p.ivTotal ?? 120))
            setRefino({ ...REF_ZERO })
            setTmElemental(p.tmElemental ?? null)
            setTmFisico(false)
            setTmAoe(!!p.tmAoe)
            if (p.shiny) setMoedaTeste('orb')
        },
        [especies],
    )

    useEffect(() => {
        if (!motor.pronto || pkSelecionado || fichaTexto || !meus.length) return
        const top = [...meus].sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0))[0]
        if (top) selecionarMeu(top)
    }, [motor.pronto, meus, pkSelecionado, fichaTexto, selecionarMeu])

    const especieAlvoId = formaAtivaId ?? speciesId

    const entradaAtual = useMemo<CalcEntradaPk>(
        () => ({
            speciesId: especieAlvoId,
            level,
            potencia,
            quality,
            shiny,
            ivs,
            refino,
            tmElemental,
            tmFisico,
            tmAoe,
            origem: speciesId,
        }),
        [especieAlvoId, level, potencia, quality, shiny, ivs, refino, tmElemental, tmFisico, tmAoe, speciesId],
    )

    useEffect(() => {
        if (!motor.pronto || subAba !== 'avaliar') return
        const t = setTimeout(() => {
            void api.calcSimular({ ...entradaAtual, speciesId }).then(setSim)
        }, 80)
        return () => clearTimeout(t)
    }, [motor.pronto, subAba, entradaAtual, speciesId])

    useEffect(() => {
        if (!motor.pronto || subAba !== 'avaliar') return
        const t = setTimeout(() => {
            void api.calcPreco(entradaAtual).then(setPrecoModelo)
        }, 180)
        return () => clearTimeout(t)
    }, [motor.pronto, subAba, entradaAtual])

    useEffect(() => {
        if (!motor.pronto || subAba !== 'avaliar') return
        const t = setTimeout(() => {
            void api
                .avaliarMercado({
                    speciesId: especieAlvoId,
                    nome: sim?.nome || nomeInput,
                    shiny,
                    level,
                    nota: sim?.nota ?? undefined,
                    quality,
                    potencia,
                    ivTotal: somaSeis(ivs),
                    refinoTotal: somaSeis(refino),
                    tmAoe,
                })
                .then(setAvalLocal)
        }, 180)
        return () => clearTimeout(t)
    }, [motor.pronto, subAba, especieAlvoId, sim?.nome, sim?.nota, nomeInput, shiny, level, quality, potencia, ivs, refino, tmAoe, versaoMercado])

    const buscarHistoricoAgora = async () => {
        setBuscandoHistorico(true)
        try {
            const res = await api.buscarHistoricoMercado({ speciesId: especieAlvoId, nome: sim?.nome || nomeInput, shiny, forcar: true })
            setStatusHistorico(res.mensagem)
        } finally {
            setBuscandoHistorico(false)
        }
    }

    const aplicarFichaColada = async (texto: string) => {
        setFichaTexto(texto)
        if (!texto.trim()) {
            setFeedbackFicha('')
            return
        }
        const f = await api.calcLerFicha(texto).catch(() => null)
        if (!f) {
            setFeedbackFicha('Formato não reconhecido. Use o botão "Copiar p/ ChatGPT" da ficha do Pokémon no jogo.')
            return
        }
        setPkSelecionado(null)
        if (f.speciesId) setSpeciesId(f.speciesId)
        if (f.nome) setNomeInput(f.nome)
        setFormaAtivaId(null)
        if (f.level != null) {
            setLevelOriginal(f.level)
            setLevel(f.level)
        }
        if (f.quality != null) setQuality(f.quality)
        if (f.potencia != null) setPotencia(f.potencia)
        setShiny(f.shiny)
        if (f.shiny) setMoedaTeste('orb')
        setIvs({
            hp: f.ivs.hp ?? ivs.hp,
            atk: f.ivs.atk ?? ivs.atk,
            def: f.ivs.def ?? ivs.def,
            spAtk: f.ivs.spAtk ?? ivs.spAtk,
            spDef: f.ivs.spDef ?? ivs.spDef,
            speed: f.ivs.speed ?? ivs.speed,
        })
        setRefino(f.refino)
        setTmElemental(f.tmElemental)
        setTmFisico(f.tmFisico)
        setTmAoe(f.tmAoe)
        setFeedbackFicha(`Ficha lida: ${f.nome ?? 'Pokémon'} (Nv. ${f.level ?? '?'} · Q ${f.quality ?? '?'} · P${f.potencia ?? '?'}).`)
    }

    const colarClipboard = async () => {
        try {
            const txt = await navigator.clipboard.readText()
            if (txt) await aplicarFichaColada(txt)
            else setFeedbackFicha('Área de transferência vazia.')
        } catch {
            setFeedbackFicha('Clique na caixa e pressione Ctrl+V.')
        }
    }

    const aoTrocarNome = (txt: string) => {
        setPkSelecionado(null)
        setNomeInput(txt)
        const match = especies.find((e) => e.nome.toLowerCase() === txt.trim().toLowerCase())
        if (match) {
            setSpeciesId(match.speciesId)
            setFormaAtivaId(null)
        }
    }

    const formaSelecionada = useMemo(() => {
        if (!sim) return null
        return sim.formas.find((f) => f.speciesId === especieAlvoId) ?? sim.formas[0] ?? null
    }, [sim, especieAlvoId])

    const megasDisponiveis = useMemo(() => (sim?.formas ?? []).filter((f) => f.mega), [sim])
    const melhorMega = useMemo(
        () => (megasDisponiveis.length ? [...megasDisponiveis].sort((a, b) => b.pvp - a.pvp)[0] : null),
        [megasDisponiveis],
    )
    const megaExibida = useMemo(
        () => megasDisponiveis.find((f) => f.speciesId === formaAtivaId) ?? melhorMega,
        [megasDisponiveis, formaAtivaId, melhorMega],
    )

    const contasDisp = useMemo(() => [...new Set(meus.map((p) => p.conta))].sort(), [meus])
    const meusFiltrados = useMemo(() => {
        const q = buscaMeus.trim().toLowerCase()
        return [...meus]
            .filter((p) => (contaFiltro === 'todas' || p.conta === contaFiltro) && (!q || p.nome.toLowerCase().includes(q)))
            .sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0))
            .slice(0, 60)
    }, [meus, contaFiltro, buscaMeus])

    const eleg = useMemo(
        () => elegivelMercado({ level, nota: formaSelecionada?.nota ?? sim?.nota, shiny, potencia, lendario: sim?.lendario }),
        [level, formaSelecionada?.nota, sim?.nota, shiny, potencia, sim?.lendario],
    )

    const melhorMoeda = useMemo(
        () => (!shiny ? melhorMoedaVenda(precoModelo?.gemas?.justo, precoModelo?.coins?.justo, precoModelo?.cambio) : null),
        [shiny, precoModelo],
    )

    const precoTesteNum = Number(precoTeste.replace(/\./g, '').replace(',', '.'))
    const vereditoTeste = useMemo(() => {
        if (!Number.isFinite(precoTesteNum) || precoTesteNum <= 0) return null
        const liq = liquidoAposTaxa(precoTesteNum, moedaTeste)
        const taxa = taxaMercadoPct(precoTesteNum, moedaTeste)
        const justo = moedaTeste === 'orb' ? precoModelo?.gemas?.justo : precoModelo?.coins?.justo
        const diffPct = justo ? Math.round(((precoTesteNum - justo) / justo) * 100) : undefined
        const faixa =
            diffPct == null
                ? null
                : diffPct <= -12
                    ? { rotulo: 'Abaixo do mercado (barato / vende rápido)', classe: 'e-ok' }
                    : diffPct <= 12
                        ? { rotulo: 'Preço justo de mercado', classe: 'e-carregando' }
                        : { rotulo: 'Acima do mercado (caro / esperar)', classe: 'e-caiu' }
        return { liq, taxa, diffPct, faixa }
    }, [precoTesteNum, moedaTeste, precoModelo])

    const lookPrincipal = shiny
        ? (formaSelecionada?.lookShiny ?? formaSelecionada?.looktype ?? sim?.lookShiny ?? sim?.looktype)
        : (formaSelecionada?.looktype ?? sim?.looktype)

    const comparaveisLocais = avalLocal ? avalLocal[abaComp].comparaveis : []

    return (
        <div className="pagina-interna" style={{ maxWidth: 1440 }}>
            <datalist id="calc-especies-dl">
                {especies.map((e) => (
                    <option key={e.speciesId} value={e.nome} />
                ))}
            </datalist>

            <div className="pvp-topo">
                <h1>
                    <Calculator size={20} style={{ verticalAlign: -3, marginRight: 6 }} />
                    Calculadora
                </h1>
                <div className="segmentos">
                    <button className={subAba === 'avaliar' ? 'ativo' : ''} onClick={() => setSubAba('avaliar')}>
                        Avaliar &amp; Preços
                    </button>
                    <button className={subAba === 'comparar' ? 'ativo' : ''} onClick={() => setSubAba('comparar')}>
                        <ArrowLeftRight size={14} style={{ verticalAlign: -2, marginRight: 4 }} />
                        Comparar Pokémon (Nv. 2000 + Mega)
                    </button>
                </div>
                <span className="espaco" />
                <button className="fantasma" onClick={() => void iniciarMotor(true)} disabled={carregando}>
                    <RefreshCw size={14} className={carregando ? 'girando' : ''} /> {carregando ? 'Carregando motor…' : 'Atualizar dados do jogo'}
                </button>
            </div>

            <p className="fonte">
                Motor e fórmulas oficiais do <b>pokepocketferramentas</b>
                {motor.versaoJogo ? ` (jogo v${motor.versaoJogo} · ${motor.especies} espécies)` : ''}
                {precoModelo?.atualizadoEm ? ` · modelo de preços até ${precoModelo.atualizadoEm}` : ''}
                {precoModelo?.cambio ? ` · câmbio: 1 💎 = ${fmtCurto(precoModelo.cambio)} 🪙` : ''}
            </p>

            {!motor.pronto ? (
                <section className="cartao" style={{ padding: 24, textAlign: 'center' }}>
                    {carregando ? (
                        <p className="dica">Baixando catálogo oficial do jogo e modelo de preços (fica em cache local)…</p>
                    ) : (
                        <>
                            <p style={{ color: 'var(--erro)' }}>Não foi possível carregar o motor da calculadora: {motor.erro}</p>
                            <button className="primario" onClick={() => void iniciarMotor(true)}>
                                Tentar novamente
                            </button>
                        </>
                    )}
                </section>
            ) : subAba === 'comparar' ? (
                <ComparadorPokemons especies={especies} meus={meus} />
            ) : (
                <>
                    {/* Faixa superior em evidência: Colar Ficha + Nível + Mega & Poder PvP oficial */}
                    <div className="calc-hero">
                        <section className="cartao calc-ficha-box">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                                <h2 style={{ margin: 0 }}>
                                    <ClipboardPaste size={15} style={{ verticalAlign: -2, marginRight: 5 }} />
                                    Colar ficha do Pokémon
                                </h2>
                                <span className="espaco" />
                                <button className="primario" style={{ padding: '4px 10px', fontSize: 12.5 }} onClick={() => void colarClipboard()}>
                                    Colar da área de transferência
                                </button>
                                {fichaTexto && (
                                    <button
                                        className="fantasma"
                                        style={{ padding: '4px 8px', fontSize: 12 }}
                                        onClick={() => {
                                            setFichaTexto('')
                                            setFeedbackFicha('')
                                        }}
                                    >
                                        Limpar
                                    </button>
                                )}
                            </div>
                            <textarea
                                rows={4}
                                placeholder="Cole aqui o texto do botão 'Copiar p/ ChatGPT' da ficha no jogo (lê espécie, shiny, nível, qualidade, potência, nota, os 6 IVs, refino por stat e Z-Move)…"
                                value={fichaTexto}
                                onChange={(e) => void aplicarFichaColada(e.target.value)}
                            />
                            {feedbackFicha && (
                                <small className="dica" style={{ display: 'block', marginTop: 6, color: 'var(--ok)' }}>
                                    {feedbackFicha}
                                </small>
                            )}
                        </section>

                        <section className="cartao calc-pvp-hero">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                                <Sprite looktype={lookPrincipal ?? undefined} speciesId={especieAlvoId} tam={46} />
                                <div>
                                    <h2 style={{ margin: 0 }}>
                                        {formaSelecionada?.nome || sim?.nome || nomeInput}
                                        {shiny && ' ✨'}
                                    </h2>
                                    <small className="dica num">
                                        Nv. <b>{level}</b> (PvP: <b>{sim?.nivelPvp ?? nivelNoGinasio(level)}</b>) · Nota{' '}
                                        <b>{formaSelecionada?.nota != null ? formaSelecionada.nota.toFixed(3) : '—'}</b> · Score PvP{' '}
                                        <b>{sim?.score.pvp ?? '—'}/1000</b> · Golpe: <b>{formaSelecionada?.golpe?.nome ?? '—'}</b>
                                    </small>
                                </div>
                                <span className="espaco" />
                                {sim && sim.formas.length > 1 && (
                                    <div className="segmentos">
                                        {sim.formas.map((f) => (
                                            <button
                                                key={f.speciesId}
                                                className={especieAlvoId === f.speciesId ? 'ativo' : ''}
                                                onClick={() => setFormaAtivaId(f.speciesId)}
                                            >
                                                {f.mega && <Zap size={11} style={{ verticalAlign: -1, marginRight: 2 }} />}
                                                {f.nome}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Controle rápido de nível */}
                            <div className="calc-nivel-bar">
                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                                    <span>Nível:</span>
                                    <input
                                        type="number"
                                        min={1}
                                        max={10000}
                                        value={level}
                                        onChange={(e) => setLevel(Math.max(1, Math.min(10000, Number(e.target.value) || 1)))}
                                        style={{ width: 88 }}
                                    />
                                </label>
                                <div className="segmentos">
                                    {levelOriginal != null && (
                                        <button className={level === levelOriginal ? 'ativo' : ''} onClick={() => setLevel(levelOriginal)}>
                                            Atual ({levelOriginal})
                                        </button>
                                    )}
                                    {NIVEIS_RAPIDOS.map((lv) => (
                                        <button key={lv} className={level === lv ? 'ativo' : ''} onClick={() => setLevel(lv)}>
                                            {lv}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Destaque: Poder PvP Normal vs Mega */}
                            <div className="calc-pvp-cards num">
                                <div className={`calc-pvp-card ${!formaSelecionada?.mega ? 'ativo' : ''}`}>
                                    <span>
                                        <Swords size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                                        Poder PvP ({sim?.nome ?? 'Base'})
                                    </span>
                                    <strong>{fmtNum(sim?.pvp)}</strong>
                                    <small>
                                        PvE: {fmtCurto(sim?.pve)} · Poder ficha: {fmtNum(sim?.poder)} · Alcance:{' '}
                                        {sim?.alcance === 1 ? '1 🗡️' : `${sim?.alcance ?? 1} 🏹`}
                                    </small>
                                </div>

                                {megaExibida ? (
                                    <div className={`calc-pvp-card mega ${formaSelecionada?.mega ? 'ativo' : ''}`}>
                                        <span>
                                            <Zap size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                                            Como fica na {megaExibida.nome} ({sim ? fmtPctDiff(megaExibida.pvp, sim.pvp) : ''})
                                        </span>
                                        <strong>{fmtNum(megaExibida.pvp)}</strong>
                                        <small>
                                            PvE: {fmtCurto(megaExibida.pve)} · Nota: {megaExibida.nota?.toFixed(3) ?? '—'} · Alcance:{' '}
                                            {megaExibida.alcance === 1 ? '1 🗡️' : `${megaExibida.alcance} 🏹`}
                                        </small>
                                    </div>
                                ) : (
                                    <div className="calc-pvp-card">
                                        <span>Mega Evolução</span>
                                        <strong style={{ fontSize: 15, color: 'var(--t2)' }}>Sem Mega</strong>
                                        <small>Esta linha evolutiva não possui forma Mega cadastrada no jogo.</small>
                                    </div>
                                )}
                            </div>
                        </section>
                    </div>

                    <div className="duas-colunas">
                        {/* Coluna esquerda: contas + ficha editável + IVs/Refino */}
                        <div>
                            {meus.length > 0 && (
                                <section className="cartao">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                                        <h2 style={{ margin: 0 }}>Puxar das minhas contas</h2>
                                        <span className="espaco" />
                                        {contasDisp.length > 1 && (
                                            <select value={contaFiltro} onChange={(e) => setContaFiltro(e.target.value)} style={{ padding: '4px 8px', fontSize: 12.5 }}>
                                                <option value="todas">Todas ({meus.length})</option>
                                                {contasDisp.map((c) => (
                                                    <option key={c} value={c}>
                                                        {c}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </div>
                                    <input placeholder="Filtrar meus Pokémon…" value={buscaMeus} onChange={(e) => setBuscaMeus(e.target.value)} style={{ marginBottom: 8 }} />
                                    <div className="calc-meus-lista">
                                        {meusFiltrados.map((p, idx) => (
                                            <button
                                                key={`${p.conta}-${p.id ?? p.nome}-${idx}`}
                                                className={`calc-pk-item ${pkSelecionado === p ? 'ativo' : ''}`}
                                                onClick={() => selecionarMeu(p)}
                                            >
                                                <Sprite looktype={p.looktype} speciesId={p.speciesId} tam={30} />
                                                <div className="calc-pk-info">
                                                    <strong>
                                                        {p.nome}
                                                        {p.shiny && ' ✨'}
                                                    </strong>
                                                    <small className="num">
                                                        Nv {p.level ?? '?'} · Q {p.quality != null ? p.quality.toFixed(3) : '?'} · P{p.potencia ?? 1}
                                                        {p.nota != null ? ` · Nota ${p.nota.toFixed(2)}` : ''}
                                                        {p.ivTotal != null ? ` · IV ${p.ivTotal}` : ''}
                                                    </small>
                                                </div>
                                                <small className="t3">{p.conta}</small>
                                            </button>
                                        ))}
                                    </div>
                                </section>
                            )}

                            <section className="cartao">
                                <h2 style={{ marginBottom: 10 }}>Atributos do Pokémon</h2>
                                <label className="campo">
                                    <span>Espécie</span>
                                    <input list="calc-especies-dl" value={nomeInput} onChange={(e) => aoTrocarNome(e.target.value)} />
                                </label>

                                <div className="calc-grid-3">
                                    <label className="campo">
                                        <span>Qualidade (0,8 – 1,8)</span>
                                        <input
                                            type="number"
                                            min={0.8}
                                            max={1.8}
                                            step={0.001}
                                            value={quality}
                                            onChange={(e) => setQuality(Math.max(0.8, Math.min(1.8, Number(e.target.value) || 0.8)))}
                                        />
                                    </label>
                                    <label className="campo">
                                        <span>Potência</span>
                                        <select value={potencia} onChange={(e) => setPotencia(Number(e.target.value))} style={{ width: '100%' }}>
                                            {[1, 2, 3, 4, 5].map((p) => (
                                                <option key={p} value={p}>
                                                    P{p} (+{BONUS_POTENCIA_PCT[p]}%)
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label className="campo">
                                        <span>IV Total ({somaSeis(ivs)}/192)</span>
                                        <input
                                            type="number"
                                            min={6}
                                            max={192}
                                            value={somaSeis(ivs)}
                                            onChange={(e) => setIvs(distribuirIvTotal(Number(e.target.value) || 6))}
                                        />
                                    </label>
                                </div>

                                <div className="calc-grid-3">
                                    <label className="campo">
                                        <span>Z-Move (TM Elemental)</span>
                                        <select value={tmElemental ?? ''} onChange={(e) => setTmElemental(e.target.value || null)} style={{ width: '100%' }}>
                                            <option value="">Sem TM</option>
                                            {TIPOS_POKEMON.map((t) => (
                                                <option key={t} value={t}>
                                                    {t}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label className="chave" style={{ marginTop: 22 }}>
                                        <input type="checkbox" checked={tmFisico} onChange={(e) => setTmFisico(e.target.checked)} />
                                        <i />
                                        <span>TM Físico</span>
                                    </label>
                                    <label className="chave" style={{ marginTop: 22 }}>
                                        <input type="checkbox" checked={tmAoe} onChange={(e) => setTmAoe(e.target.checked)} />
                                        <i />
                                        <span>TM AoE</span>
                                    </label>
                                </div>

                                <div className="linha-opcoes" style={{ marginTop: 4 }}>
                                    <label className="chave">
                                        <input type="checkbox" checked={shiny} onChange={(e) => setShiny(e.target.checked)} />
                                        <i />
                                        <span>
                                            <Sparkles size={13} style={{ verticalAlign: -2 }} /> Shiny (×3)
                                        </span>
                                    </label>
                                    {sim?.lendario && <span className="estado e-ok">Lendário/Mítico (×4)</span>}
                                </div>
                            </section>

                            <section className="cartao">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <h2 style={{ margin: 0 }}>IVs, Refino e Stats (Nv. {level} / PvP {sim?.nivelPvp ?? ''})</h2>
                                    <span className="espaco" />
                                    <button className="fantasma" style={{ padding: '4px 10px', fontSize: 12.5 }} onClick={() => setMostrarIvsRefino(!mostrarIvsRefino)}>
                                        {mostrarIvsRefino ? 'Ocultar' : 'Expandir'}
                                    </button>
                                </div>
                                {mostrarIvsRefino && formaSelecionada && (
                                    <table className="tabela" style={{ marginTop: 10 }}>
                                        <thead>
                                            <tr>
                                                <th>Stat</th>
                                                <th>IV (0–32)</th>
                                                <th>Refino (+)</th>
                                                <th>Nv. {level}</th>
                                                <th>PvP ({sim?.nivelPvp})</th>
                                            </tr>
                                        </thead>
                                        <tbody className="num">
                                            {STATS_ORDEM.map(([k, rot]) => (
                                                <tr key={k}>
                                                    <td>
                                                        <b>{rot}</b>
                                                    </td>
                                                    <td>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            max={32}
                                                            value={ivs[k]}
                                                            onChange={(e) => setIvs({ ...ivs, [k]: Math.max(0, Math.min(32, Number(e.target.value) || 0)) })}
                                                            style={{ width: 62 }}
                                                        />
                                                    </td>
                                                    <td>
                                                        {k === 'speed' ? (
                                                            <span className="t3">—</span>
                                                        ) : (
                                                            <input
                                                                type="number"
                                                                min={0}
                                                                max={999}
                                                                value={refino[k]}
                                                                onChange={(e) => setRefino({ ...refino, [k]: Math.max(0, Number(e.target.value) || 0) })}
                                                                style={{ width: 68 }}
                                                            />
                                                        )}
                                                    </td>
                                                    <td>{fmtNum(formaSelecionada.stats[k])}</td>
                                                    <td>
                                                        <b>{fmtNum(formaSelecionada.statsPvp[k])}</b>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </section>
                        </div>

                        {/* Coluna direita: Elegibilidade + Preço oficial (pokepocketferramentas) + Simulador + Histórico local */}
                        <div>
                            <section className="cartao" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                                <span className={`estado ${eleg.elegivel ? 'e-ok' : 'e-carregando'}`}>{eleg.elegivel ? 'Elegível no Mercado' : 'Fora do Mercado'}</span>
                                <span className="dica" style={{ margin: 0 }}>
                                    {eleg.motivo}
                                </span>
                                {melhorMoeda && (
                                    <>
                                        <span className="espaco" />
                                        <span className="estado e-ok">
                                            Melhor vender em {melhorMoeda.moeda === 'orb' ? '💎 Gemas' : '🪙 Ouro'} (+{melhorMoeda.ganhoPct}% líquido)
                                        </span>
                                    </>
                                )}
                            </section>

                            {/* Preço oficial do modelo pokepocketferramentas */}
                            <div className="duas" style={{ alignItems: 'stretch' }}>
                                <div className="cartao calc-moeda">
                                    <div className="calc-moeda-topo">
                                        <h2 style={{ margin: 0 }}>💎 Gemas (modelo oficial)</h2>
                                        {precoModelo?.confianca != null && <span className="estado e-ok">Confiança {precoModelo.confianca}%</span>}
                                    </div>
                                    <p className="dica" style={{ marginBottom: 10 }}>
                                        {precoModelo?.vendas ? `${precoModelo.vendas.toLocaleString('pt-BR')} vendas da espécie` : 'Modelo estatístico do mercado'}
                                        {precoModelo?.briao ? ' · calibrado com Brião' : ''}
                                    </p>
                                    {precoModelo?.gemas ? (
                                        <div className="calc-faixas num">
                                            <div className="calc-faixa">
                                                <span>Rápido (P20)</span>
                                                <b>{fmtMoeda(precoModelo.gemas.rapido, 'orb')}</b>
                                                <small>Líq.: {fmtMoeda(liquidoAposTaxa(precoModelo.gemas.rapido, 'orb'), 'orb')}</small>
                                            </div>
                                            <div className="calc-faixa destaque">
                                                <span>Justo (P50)</span>
                                                <b>{fmtMoeda(precoModelo.gemas.justo, 'orb')}</b>
                                                <small>
                                                    Líq.: {fmtMoeda(liquidoAposTaxa(precoModelo.gemas.justo, 'orb'), 'orb')} (-{taxaMercadoPct(precoModelo.gemas.justo, 'orb')}%)
                                                </small>
                                            </div>
                                            <div className="calc-faixa">
                                                <span>Esperar (P80)</span>
                                                <b>{fmtMoeda(precoModelo.gemas.esperar, 'orb')}</b>
                                                <small>Líq.: {fmtMoeda(liquidoAposTaxa(precoModelo.gemas.esperar, 'orb'), 'orb')}</small>
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="dica">{precoModelo?.erro || 'Sem estimativa em Gemas para esta espécie.'}</p>
                                    )}
                                </div>

                                <div className="cartao calc-moeda">
                                    <div className="calc-moeda-topo">
                                        <h2 style={{ margin: 0 }}>🪙 Ouro (modelo oficial)</h2>
                                        {shiny && <span className="estado">Shiny só em Gemas</span>}
                                    </div>
                                    <p className="dica" style={{ marginBottom: 10 }}>
                                        Taxa fixa de 15% na venda em Coins.
                                    </p>
                                    {!shiny && precoModelo?.coins ? (
                                        <div className="calc-faixas num">
                                            <div className="calc-faixa">
                                                <span>Rápido (P20)</span>
                                                <b>{fmtMoeda(precoModelo.coins.rapido, 'gold')}</b>
                                                <small>Líq.: {fmtMoeda(liquidoAposTaxa(precoModelo.coins.rapido, 'gold'), 'gold')}</small>
                                            </div>
                                            <div className="calc-faixa destaque">
                                                <span>Justo (P50)</span>
                                                <b>{fmtMoeda(precoModelo.coins.justo, 'gold')}</b>
                                                <small>Líq.: {fmtMoeda(liquidoAposTaxa(precoModelo.coins.justo, 'gold'), 'gold')}</small>
                                            </div>
                                            <div className="calc-faixa">
                                                <span>Esperar (P80)</span>
                                                <b>{fmtMoeda(precoModelo.coins.esperar, 'gold')}</b>
                                                <small>Líq.: {fmtMoeda(liquidoAposTaxa(precoModelo.coins.esperar, 'gold'), 'gold')}</small>
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="dica">{shiny ? 'Shinies no PokeIdle são negociados apenas em Gemas.' : precoModelo?.erro || 'Sem estimativa em Coins.'}</p>
                                    )}
                                </div>
                            </div>

                            <section className="cartao">
                                <h2>Simular anúncio ou conferir oferta</h2>
                                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                                    <input
                                        type="number"
                                        min={0}
                                        placeholder="Digite o valor (ex.: 1500)"
                                        value={precoTeste}
                                        onChange={(e) => setPrecoTeste(e.target.value)}
                                        style={{ width: 200 }}
                                    />
                                    <div className="segmentos">
                                        <button className={moedaTeste === 'orb' ? 'ativo' : ''} onClick={() => setMoedaTeste('orb')}>
                                            💎 Gemas
                                        </button>
                                        <button className={moedaTeste === 'gold' ? 'ativo' : ''} onClick={() => setMoedaTeste('gold')}>
                                            🪙 Ouro
                                        </button>
                                    </div>
                                    {vereditoTeste && (
                                        <span className="dica num" style={{ margin: 0 }}>
                                            Líquido: <b>{fmtMoeda(vereditoTeste.liq, moedaTeste)}</b> (taxa efetiva {vereditoTeste.taxa}%)
                                            {vereditoTeste.diffPct != null && (
                                                <>
                                                    {' '}
                                                    · <b>{vereditoTeste.diffPct > 0 ? `+${vereditoTeste.diffPct}%` : `${vereditoTeste.diffPct}%`}</b> vs preço justo
                                                </>
                                            )}
                                        </span>
                                    )}
                                </div>
                                {vereditoTeste?.faixa && (
                                    <div style={{ marginTop: 10 }}>
                                        <span className={`estado ${vereditoTeste.faixa.classe}`}>{vereditoTeste.faixa.rotulo}</span>
                                    </div>
                                )}
                            </section>

                            {/* Histórico observado nas suas contas (complementar ao modelo público) */}
                            <section className="cartao">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                                    <h2 style={{ margin: 0 }}>Vendas observadas nas suas contas</h2>
                                    <span className="espaco" />
                                    <button className="fantasma" style={{ padding: '4px 9px', fontSize: 12 }} onClick={() => void buscarHistoricoAgora()} disabled={buscandoHistorico}>
                                        <Download size={13} className={buscandoHistorico ? 'girando' : ''} /> {buscandoHistorico ? 'Consultando…' : 'Puxar do jogo'}
                                    </button>
                                    <div className="segmentos">
                                        <button className={abaComp === 'orb' ? 'ativo' : ''} onClick={() => setAbaComp('orb')}>
                                            💎 Gemas ({avalLocal ? avalLocal.orb.vendasN + avalLocal.orb.anunciosN : 0})
                                        </button>
                                        <button className={abaComp === 'gold' ? 'ativo' : ''} onClick={() => setAbaComp('gold')}>
                                            🪙 Ouro ({avalLocal ? avalLocal.gold.vendasN + avalLocal.gold.anunciosN : 0})
                                        </button>
                                    </div>
                                </div>
                                {statusHistorico && (
                                    <p className="dica" style={{ marginBottom: 8 }}>
                                        {statusHistorico}
                                    </p>
                                )}

                                {comparaveisLocais.length === 0 ? (
                                    <p className="dica" style={{ margin: 0 }}>
                                        Nenhum registro local em {abaComp === 'orb' ? 'Gemas' : 'Ouro'} ainda. O preço acima já vem pronto do modelo oficial do pokepocketferramentas.
                                    </p>
                                ) : (
                                    <table className="tabela selecionavel">
                                        <thead>
                                            <tr>
                                                <th>Tipo</th>
                                                <th>Match</th>
                                                <th>Preço</th>
                                                <th>Nv</th>
                                                <th>Nota</th>
                                                <th>Q</th>
                                                <th>P</th>
                                                <th>IV</th>
                                                <th>Quando</th>
                                            </tr>
                                        </thead>
                                        <tbody className="num">
                                            {comparaveisLocais.map((c, i) => (
                                                <tr key={i}>
                                                    <td>
                                                        <span className={`estado ${c.origem === 'venda' ? 'e-ok' : ''}`}>{c.origem === 'venda' ? 'Venda' : 'Anúncio'}</span>
                                                    </td>
                                                    <td>{c.similaridade}%</td>
                                                    <td>
                                                        <b>{fmtMoeda(c.preco, c.moeda)}</b>
                                                    </td>
                                                    <td>{c.nivel ?? '—'}</td>
                                                    <td>{c.nota != null ? c.nota.toFixed(2) : '—'}</td>
                                                    <td>{c.quality != null ? c.quality.toFixed(3) : '—'}</td>
                                                    <td>{c.potencia != null ? `P${c.potencia}` : '—'}</td>
                                                    <td>{c.ivTotal ?? '—'}</td>
                                                    <td className="t3">{fmtData(c.quando)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </section>
                        </div>
                    </div>
                </>
            )}
        </div>
    )
}
