import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import {
    AlertTriangle,
    ChevronDown,
    ChevronRight,
    ClipboardPaste,
    Compass,
    MapPin,
    RefreshCw,
    ShieldCheck,
    SlidersHorizontal,
    Sparkles,
    Trophy,
    Zap,
} from 'lucide-react'
import { BONUS_POTENCIA_PCT, distribuirIvTotal, TIPOS_POKEMON } from '@shared/calculadora'
import type {
    CalcEspecieResumo,
    CalcSimulacao,
    EstadoContaHunt,
    HuntLinha,
    HuntObjetivo,
    HuntOpcoes,
    HuntResultadoAnalise,
    HuntStatusMotor,
    MeuPokemon,
    StatsSeis,
} from '@shared/types'
import { api } from '../api'
import { Sprite } from './PvP'

const REGIOES_NOME: Record<string, string> = {
    kanto: 'Kanto',
    johto: 'Johto',
    hoenn: 'Hoenn',
    sinnoh: 'Sinnoh',
    unova: 'Unova',
    kalos: 'Kalos',
    alola: 'Alola',
    galar: 'Galar',
    paldea: 'Paldea',
    outland: 'Outland',
    orre: 'Orre',
}

const OBJETIVOS: { id: HuntObjetivo; rotulo: string }[] = [
    { id: 'xp', rotulo: 'XP Pokémon/h' },
    { id: 'xpTreinador', rotulo: 'XP Treinador/h' },
    { id: 'coins', rotulo: 'Coins líq./h' },
    { id: 'cap', rotulo: 'Capturas/h' },
    { id: 'shiny', rotulo: 'Shiny/h' },
    { id: 'ovo', rotulo: 'Frag. Ovo/h' },
]

const IV_PADRAO: StatsSeis = { hp: 20, atk: 20, def: 20, spAtk: 20, spDef: 20, speed: 20 }
const REF_ZERO: StatsSeis = { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 }

const fmtInt = (n?: number | null) => (n != null && Number.isFinite(n) ? Math.round(n).toLocaleString('pt-BR') : '—')
const fmtCurto = (n?: number | null) => {
    if (n == null || !Number.isFinite(n)) return '—'
    return Math.abs(n) < 10_000
        ? Math.round(n).toLocaleString('pt-BR')
        : new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumSignificantDigits: 3 }).format(n)
}
const fmtTempo = (h?: number | null) => {
    if (h == null || !Number.isFinite(h) || h <= 0) return '—'
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`
    if (h < 48) return `${h.toFixed(1).replace('.', ',')} h`
    const dias = h / 24
    return dias < 60 ? `${dias.toFixed(1).replace('.', ',')} dias` : `${fmtCurto(dias)} dias`
}
const somaSeis = (s: StatsSeis) => s.hp + s.atk + s.def + s.spAtk + s.spDef + s.speed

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

const OP_PADRAO: HuntOpcoes = {
    treinador: null,
    bike: 'comum',
    vip: true,
    pocao: true,
    xpBoost: false,
    xpBoostPokemon: false,
    lootBoost: false,
    sacrificio: false,
    boostGuild: false,
    guildPos: 0,
    twitch: false,
    kick: false,
    bolaId: 4, // Ultra Ball por padrão
    captureBoost: false,
    shinyLure: false,
    liveCaptura: false,
    atrasados: false,
    atrasadosAlvo: null,
    podio: 0,
    tipoDoDia: 'auto',
    escudo: false,
    usarEventoServidor: true,
    objetivo: 'xp',
    soLiberadas: true,
    semMortes: true,
    regiao: '',
    busca: '',
    minhaHunt: '',
    limite: 80,
}

function seloRisco(l: HuntLinha) {
    if (l.umHit) return { texto: '1-hit', classe: 'e-caiu', detalhe: `Pior golpe: ${Math.round(l.hitPct * 100)}% do HP` }
    if (l.mortesH > 0.05) {
        return {
            texto: `${l.mortesH.toFixed(1).replace('.', ',')}/h`,
            classe: 'e-carregando',
            detalhe: `Perde ${Math.round((1 - l.uptime) * 100)}% do tempo morrendo`,
        }
    }
    return { texto: 'Seguro', classe: 'e-ok', detalhe: `Pior golpe: ${Math.round(Math.min(9.99, l.hitPct) * 100)}% do HP` }
}

function valorPrincipal(l: HuntLinha, obj: HuntObjetivo) {
    switch (obj) {
        case 'xpTreinador':
            return `${fmtCurto(l.xpTreinadorH)} XP/h`
        case 'coins':
            return `${fmtCurto(l.coinsLiqH)} 🪙/h`
        case 'cap':
            return `${l.capturasH.toFixed(1).replace('.', ',')} cap/h`
        case 'shiny':
            return l.horasPorShiny ? `1 / ${fmtTempo(l.horasPorShiny)}` : '—'
        case 'ovo':
            return `${l.fragOvoH.toFixed(2).replace('.', ',')} frag/h`
        default:
            return `${fmtCurto(l.xpPokemonH)} XP/h`
    }
}

function numObjetivo(l: HuntLinha, obj: HuntObjetivo) {
    if (obj === 'xpTreinador') return l.xpTreinadorH
    if (obj === 'coins') return l.coinsLiqH
    if (obj === 'cap') return l.capturasH
    if (obj === 'shiny') return l.shinyH
    if (obj === 'ovo') return l.fragOvoH
    return l.xpPokemonH
}

export function Hunts() {
    const [motor, setMotor] = useState<HuntStatusMotor>({
        pronto: false,
        versaoJogo: null,
        versaoHunts: null,
        totalHunts: 0,
        servidor: null,
        bolas: [],
        bikes: [],
        regioes: [],
    })
    const [especies, setEspecies] = useState<CalcEspecieResumo[]>([])
    const [meus, setMeus] = useState<MeuPokemon[]>([])
    const [contasEstado, setContasEstado] = useState<EstadoContaHunt[]>([])
    const [contaAtiva, setContaAtiva] = useState<string | null>(null)
    const [carregando, setCarregando] = useState(true)
    const [analisando, setAnalisando] = useState(false)

    // Pokémon alvo
    const [speciesId, setSpeciesId] = useState<number | null>(null)
    const [nomeInput, setNomeInput] = useState('')
    const [formaAtivaId, setFormaAtivaId] = useState<number | null>(null)
    const [level, setLevel] = useState(100)
    const [quality, setQuality] = useState(1.5)
    const [potencia, setPotencia] = useState(1)
    const [shiny, setShiny] = useState(false)
    const [ivs, setIvs] = useState<StatsSeis>(IV_PADRAO)
    const [refino, setRefino] = useState<StatsSeis>({ ...REF_ZERO })
    const [tmElemental, setTmElemental] = useState<string | null>(null)
    const [tmFisico, setTmFisico] = useState(false)
    const [tmAoe, setTmAoe] = useState(false)

    // Colar ficha + painel de bônus
    const [fichaTexto, setFichaTexto] = useState('')
    const [feedbackFicha, setFeedbackFicha] = useState('')
    const [mostrarBonus, setMostrarBonus] = useState(false)
    const [abertaSlug, setAbertaSlug] = useState<string | null>(null)

    // Opções e resultado
    const [op, setOp] = useState<HuntOpcoes>(OP_PADRAO)
    const [simFormas, setSimFormas] = useState<CalcSimulacao | null>(null)
    const [res, setRes] = useState<HuntResultadoAnalise | null>(null)

    const mudarOp = (patch: Partial<HuntOpcoes>) => setOp((cur) => ({ ...cur, ...patch }))

    const aplicarPokemon = useCallback(
        (p: MeuPokemon, estConta?: EstadoContaHunt) => {
            const esp = especies.find((e) => (p.speciesId ? e.speciesId === p.speciesId : e.nome.toLowerCase() === p.nome.toLowerCase()))
            setSpeciesId(esp?.speciesId ?? p.speciesId ?? null)
            setNomeInput(esp?.nome ?? p.nome)
            setFormaAtivaId(null)
            setLevel(p.level ?? 100)
            setQuality(p.quality ?? 1.5)
            setPotencia(p.potencia ?? 1)
            setShiny(!!p.shiny)
            setIvs(extrairIvs(p.ivs) ?? distribuirIvTotal(p.ivTotal ?? 120))
            setRefino({ ...REF_ZERO })
            setTmElemental(p.tmElemental ?? null)
            setTmFisico(false)
            setTmAoe(!!p.tmAoe)
            if (estConta) {
                setOp((cur) => ({
                    ...cur,
                    treinador: estConta.nivelTreinador ?? p.level ?? cur.treinador,
                    minhaHunt: estConta.huntAtual ?? cur.minhaHunt,
                    vip: estConta.vip ?? cur.vip,
                    bike: estConta.bike ?? cur.bike,
                    xpBoost: estConta.xpBoost ?? cur.xpBoost,
                    xpBoostPokemon: estConta.xpBoostPokemon ?? cur.xpBoostPokemon,
                    lootBoost: estConta.lootBoost ?? cur.lootBoost,
                    captureBoost: estConta.captureBoost ?? cur.captureBoost,
                    shinyLure: estConta.shinyLure ?? cur.shinyLure,
                    sacrificio: estConta.sacrificio ?? cur.sacrificio,
                    boostGuild: estConta.boostGuild ?? cur.boostGuild,
                    guildPos: estConta.guildPos ?? cur.guildPos,
                    twitch: estConta.twitch ?? cur.twitch,
                    kick: estConta.kick ?? cur.kick,
                    atrasados: !!estConta.atrasadosAlvo,
                    atrasadosAlvo: estConta.atrasadosAlvo ?? null,
                }))
            }
        },
        [especies],
    )

    const selecionarConta = useCallback(
        (nomeConta: string, listaMeus = meus, listaContas = contasEstado) => {
            setContaAtiva(nomeConta)
            const est = listaContas.find((c) => c.conta === nomeConta)
            const pksConta = listaMeus.filter((p) => p.conta === nomeConta)
            const alvo =
                (est?.pokemonAtivoId ? pksConta.find((p) => p.id === est.pokemonAtivoId) : undefined) ??
                [...pksConta].sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0))[0]
            if (alvo) aplicarPokemon(alvo, est)
            else if (est) {
                mudarOp({
                    treinador: est.nivelTreinador ?? null,
                    minhaHunt: est.huntAtual ?? '',
                })
            }
        },
        [meus, contasEstado, aplicarPokemon],
    )

    const iniciar = useCallback(async (forcar = false) => {
        setCarregando(true)
        const st = await api.huntCarregar(forcar).catch((e) => ({
            pronto: false,
            versaoJogo: null,
            versaoHunts: null,
            totalHunts: 0,
            servidor: null,
            bolas: [],
            bikes: [],
            regioes: [],
            erro: String(e),
        }))
        setMotor(st)
        if (st.pronto) {
            const [esps, m, cs] = await Promise.all([
                api.calcEspecies().catch(() => []),
                api.obterMeusPokemons().catch(() => []),
                api.huntContas().catch(() => []),
            ])
            setEspecies(esps)
            setMeus(m)
            setContasEstado(cs)
        }
        setCarregando(false)
    }, [])

    useEffect(() => {
        void iniciar(false)
    }, [iniciar])

    // Auto-seleciona a primeira conta conectada assim que o motor fica pronto.
    const nomesContas = useMemo(() => {
        const s = new Set<string>([...contasEstado.map((c) => c.conta), ...meus.map((p) => p.conta)])
        return [...s].sort()
    }, [contasEstado, meus])

    useEffect(() => {
        if (!motor.pronto || speciesId || !nomesContas.length) return
        selecionarConta(nomesContas[0], meus, contasEstado)
    }, [motor.pronto, speciesId, nomesContas, meus, contasEstado, selecionarConta])

    const especieAlvoId = formaAtivaId ?? speciesId

    // Carrega formas/Megas disponíveis para a espécie selecionada.
    useEffect(() => {
        if (!motor.pronto || !speciesId) {
            setSimFormas(null)
            return
        }
        const t = setTimeout(() => {
            void api
                .calcSimular({ speciesId, level, potencia, quality, shiny, ivs, refino, tmElemental, tmFisico, tmAoe })
                .then(setSimFormas)
                .catch(() => setSimFormas(null))
        }, 100)
        return () => clearTimeout(t)
    }, [motor.pronto, speciesId, level, potencia, quality, shiny, ivs, refino, tmElemental, tmFisico, tmAoe])

    // Roda o simulador oficial de hunts sempre que o Pokémon ou filtros mudam.
    useEffect(() => {
        if (!motor.pronto || !especieAlvoId) {
            setRes(null)
            return
        }
        let cancelado = false
        const t = setTimeout(() => {
            setAnalisando(true)
            void api
                .huntAnalisar({
                    pk: { speciesId: especieAlvoId, level, potencia, quality, shiny, ivs, refino, tmElemental, tmFisico, tmAoe },
                    op,
                })
                .then((r) => {
                    if (!cancelado) setRes(r)
                })
                .finally(() => {
                    if (!cancelado) setAnalisando(false)
                })
        }, 140)
        return () => {
            cancelado = true
            clearTimeout(t)
        }
    }, [motor.pronto, especieAlvoId, level, potencia, quality, shiny, ivs, refino, tmElemental, tmFisico, tmAoe, op])

    const aplicarFicha = async (texto: string) => {
        setFichaTexto(texto)
        if (!texto.trim()) {
            setFeedbackFicha('')
            return
        }
        const f = await api.calcLerFicha(texto).catch(() => null)
        if (!f || !f.speciesId) {
            setFeedbackFicha('Cole o texto do botão "Copiar p/ ChatGPT" da ficha do Pokémon no jogo.')
            return
        }
        setContaAtiva(null)
        setSpeciesId(f.speciesId)
        setNomeInput(f.nome ?? '')
        setFormaAtivaId(null)
        if (f.level != null) setLevel(f.level)
        if (f.quality != null) setQuality(f.quality)
        if (f.potencia != null) setPotencia(f.potencia)
        setShiny(f.shiny)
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
        if (f.level != null && !op.treinador) mudarOp({ treinador: f.level })
        setFeedbackFicha(`Ficha lida: ${f.nome} (Nv. ${f.level ?? '?'} · Q ${f.quality ?? '?'} · P${f.potencia ?? '?'}).`)
    }

    const colarClipboard = async () => {
        try {
            const txt = await navigator.clipboard.readText()
            if (txt) await aplicarFicha(txt)
            else setFeedbackFicha('Área de transferência vazia.')
        } catch {
            setFeedbackFicha('Clique na caixa e pressione Ctrl+V.')
        }
    }

    const aoTrocarNome = (txt: string) => {
        setNomeInput(txt)
        const match = especies.find((e) => e.nome.toLowerCase() === txt.trim().toLowerCase())
        if (match) {
            setSpeciesId(match.speciesId)
            setFormaAtivaId(null)
        }
    }

    const pksDaConta = useMemo(
        () => (contaAtiva ? meus.filter((p) => p.conta === contaAtiva) : meus).sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0)),
        [meus, contaAtiva],
    )

    const ganhoPct = useMemo(() => {
        if (!res?.melhor || !res?.minhaHunt || res.melhor.slug === res.minhaHunt.slug) return null
        const a = numObjetivo(res.melhor, op.objetivo)
        const b = numObjetivo(res.minhaHunt, op.objetivo)
        if (!(b > 0) || !(a > 0)) return null
        return Math.round(((a - b) / b) * 100)
    }, [res, op.objetivo])

    const formaAtiva = simFormas?.formas.find((f) => f.speciesId === especieAlvoId) ?? simFormas?.formas[0] ?? null
    const lookAtivo = shiny ? (formaAtiva?.lookShiny ?? formaAtiva?.looktype) : formaAtiva?.looktype

    return (
        <div className="pagina-interna" style={{ maxWidth: 1440 }}>
            <datalist id="hunt-especies-dl">
                {especies.map((e) => (
                    <option key={e.speciesId} value={e.nome} />
                ))}
            </datalist>

            <div className="pvp-topo">
                <h1>
                    <Compass size={20} style={{ verticalAlign: -3, marginRight: 6 }} />
                    Melhor Hunt
                </h1>
                {nomesContas.length > 0 && (
                    <div className="segmentos" title="Puxa automaticamente o Pokémon ativo, nível do treinador e bônus da conta">
                        {nomesContas.map((c) => (
                            <button key={c} className={contaAtiva === c ? 'ativo' : ''} onClick={() => selecionarConta(c)}>
                                {c}
                            </button>
                        ))}
                    </div>
                )}
                <span className="espaco" />
                <button className="fantasma" onClick={() => setMostrarBonus(!mostrarBonus)}>
                    <SlidersHorizontal size={14} /> Bônus &amp; Bike
                    {res && res.bonus.pokemon > 1.01 && <b style={{ color: 'var(--ok)' }}>×{res.bonus.pokemon.toFixed(1)}</b>}
                </button>
                <button className="fantasma" onClick={() => void iniciar(true)} disabled={carregando}>
                    <RefreshCw size={14} className={carregando ? 'girando' : ''} /> {carregando ? 'Carregando…' : 'Atualizar dados'}
                </button>
            </div>

            <p className="fonte">
                Ranking oficial de hunts com ritmo medido no jogo ({motor.totalHunts} hunts · jogo v{motor.versaoJogo ?? '?'}).
                {motor.servidor?.diaTipo && (
                    <>
                        {' · '}Dia sazonal: <b>{motor.servidor.diaTipo}</b>
                    </>
                )}
                {motor.servidor?.eventoTitulo && (motor.servidor.xpPokemonPct > 0 || motor.servidor.farmPct > 0) && (
                    <>
                        {' · '}
                        <b style={{ color: 'var(--ok)' }}>
                            {motor.servidor.eventoTitulo} (+{motor.servidor.xpPokemonPct}% XP
                            {motor.servidor.farmPct > 0 ? ` · +${motor.servidor.farmPct}% loot` : ''})
                        </b>
                    </>
                )}
            </p>

            {!motor.pronto ? (
                <section className="cartao" style={{ padding: 24, textAlign: 'center' }}>
                    {carregando ? (
                        <p className="dica">Baixando catálogo de hunts e ritmos medidos do jogo…</p>
                    ) : (
                        <>
                            <p style={{ color: 'var(--erro)' }}>Não foi possível carregar o motor de hunts: {motor.erro}</p>
                            <button className="primario" onClick={() => void iniciar(true)}>
                                Tentar novamente
                            </button>
                        </>
                    )}
                </section>
            ) : (
                <>
                    {/* Faixa superior: Pokémon / Colar ficha + Card da Melhor Hunt em destaque */}
                    <div className="hunt-topo-grid">
                        <section className="cartao">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                                {especieAlvoId && <Sprite looktype={lookAtivo ?? undefined} speciesId={especieAlvoId} tam={44} />}
                                <div style={{ minWidth: 0 }}>
                                    <h2 style={{ margin: 0 }}>
                                        {formaAtiva?.nome || nomeInput || 'Escolha ou cole um Pokémon'}
                                        {shiny && ' ✨'}
                                    </h2>
                                    <small className="dica num">
                                        Nv. {level} · Q {quality.toFixed(3)} · P{potencia} · IV {somaSeis(ivs)}/192
                                        {tmElemental ? ` · Z-${tmElemental}` : ''}
                                        {tmAoe ? ' · AoE' : ''}
                                    </small>
                                </div>
                                <span className="espaco" />
                                <button className="primario" style={{ padding: '5px 10px', fontSize: 12.5 }} onClick={() => void colarClipboard()}>
                                    <ClipboardPaste size={14} /> Colar ficha
                                </button>
                            </div>

                            {simFormas && simFormas.formas.length > 1 && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                                    <small className="t2">Forma:</small>
                                    <div className="segmentos">
                                        {simFormas.formas.map((f) => (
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
                                </div>
                            )}

                            <textarea
                                rows={2}
                                placeholder='Cole aqui a ficha ("Copiar p/ ChatGPT") ou troque o Pokémon abaixo…'
                                value={fichaTexto}
                                onChange={(e) => void aplicarFicha(e.target.value)}
                                style={{ marginBottom: 8, fontSize: 12 }}
                            />
                            {feedbackFicha && (
                                <small className="dica" style={{ display: 'block', marginBottom: 8, color: 'var(--ok)' }}>
                                    {feedbackFicha}
                                </small>
                            )}

                            <div className="hunt-pk-controles">
                                {pksDaConta.length > 0 && (
                                    <select
                                        defaultValue=""
                                        onChange={(e) => {
                                            const p = pksDaConta[Number(e.target.value)]
                                            if (p) aplicarPokemon(p)
                                            e.target.value = ''
                                        }}
                                        style={{ gridColumn: '1 / -1' }}
                                    >
                                        <option value="">Trocar por outro Pokémon da conta…</option>
                                        {pksDaConta.slice(0, 80).map((p, idx) => (
                                            <option key={`${p.conta}-${p.id ?? idx}`} value={idx}>
                                                {p.nome}
                                                {p.shiny ? ' ✨' : ''} (Nv {p.level ?? '?'} · Q {p.quality?.toFixed(2) ?? '?'} · P{p.potencia ?? 1})
                                            </option>
                                        ))}
                                    </select>
                                )}
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Espécie</span>
                                    <input list="hunt-especies-dl" value={nomeInput} onChange={(e) => aoTrocarNome(e.target.value)} />
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Nv. Pokémon</span>
                                    <input type="number" min={1} max={10000} value={level} onChange={(e) => setLevel(Math.max(1, Number(e.target.value) || 1))} />
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Nv. Treinador</span>
                                    <input
                                        type="number"
                                        min={1}
                                        max={200000}
                                        placeholder="Todos"
                                        value={op.treinador ?? ''}
                                        onChange={(e) => mudarOp({ treinador: e.target.value ? Math.max(1, Number(e.target.value)) : null })}
                                    />
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Potência</span>
                                    <select value={potencia} onChange={(e) => setPotencia(Number(e.target.value))} style={{ width: '100%' }}>
                                        {[1, 2, 3, 4, 5].map((p) => (
                                            <option key={p} value={p}>
                                                P{p} (+{BONUS_POTENCIA_PCT[p]}%)
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Z-Move (TM)</span>
                                    <select value={tmElemental ?? ''} onChange={(e) => setTmElemental(e.target.value || null)} style={{ width: '100%' }}>
                                        <option value="">Sem TM</option>
                                        {TIPOS_POKEMON.map((t) => (
                                            <option key={t} value={t}>
                                                {t}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, paddingBottom: 6 }}>
                                    <label className="chave">
                                        <input type="checkbox" checked={tmAoe} onChange={(e) => setTmAoe(e.target.checked)} />
                                        <i />
                                        <span>AoE</span>
                                    </label>
                                    <label className="chave">
                                        <input type="checkbox" checked={shiny} onChange={(e) => setShiny(e.target.checked)} />
                                        <i />
                                        <span>✨</span>
                                    </label>
                                </div>
                            </div>
                        </section>

                        {/* Card da Melhor Hunt do momento */}
                        <section className="cartao hunt-destaque">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                                <Trophy size={17} style={{ color: 'var(--ok)' }} />
                                <h2 style={{ margin: 0 }}>Melhor hunt agora ({OBJETIVOS.find((o) => o.id === op.objetivo)?.rotulo})</h2>
                                <span className="espaco" />
                                {analisando && <small className="dica">Calculando…</small>}
                                {res && !res.obedece && (
                                    <span className="estado e-caiu" title={`Treinador precisa de nível ${level - 5}+ para obedecer`}>
                                        <AlertTriangle size={12} /> Acima do nível do treinador
                                    </span>
                                )}
                            </div>

                            {!especieAlvoId ? (
                                <p className="dica">Conecte uma conta do jogo ou cole a ficha de um Pokémon ao lado para ver a melhor hunt.</p>
                            ) : !res?.melhor ? (
                                <p className="dica">
                                    Nenhuma hunt encontrada com os filtros atuais. Experimente aumentar o nível do treinador ou desmarcar "Sem mortes".
                                </p>
                            ) : (
                                <>
                                    <div className="hunt-melhor-cab">
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                            {res.melhor.especies.slice(0, 3).map((e) => (
                                                <Sprite key={e.id} looktype={e.looktype ?? undefined} speciesId={e.id} tam={40} />
                                            ))}
                                        </div>
                                        <div>
                                            <strong className="hunt-melhor-nome">{res.melhor.nome}</strong>
                                            <div className="dica num">
                                                Nv. <b>{fmtInt(res.melhor.nivel)}</b>
                                                {res.melhor.regiao ? ` · ${REGIOES_NOME[res.melhor.regiao] ?? res.melhor.regiao}` : ''}
                                                {res.melhor.melhorGolpe ? ` · Golpe: ${res.melhor.melhorGolpe.nome} (${res.melhor.efetividade}×)` : ''}
                                            </div>
                                        </div>
                                        <span className="espaco" />
                                        <span className={`estado ${seloRisco(res.melhor).classe}`}>{seloRisco(res.melhor).texto}</span>
                                    </div>

                                    <div className="hunt-kpis num">
                                        <div className="hunt-kpi">
                                            <span>XP Pokémon/h</span>
                                            <b>{fmtCurto(res.melhor.xpPokemonH)}</b>
                                        </div>
                                        <div className="hunt-kpi">
                                            <span>XP Treinador/h</span>
                                            <b>{fmtCurto(res.melhor.xpTreinadorH)}</b>
                                        </div>
                                        <div className="hunt-kpi">
                                            <span>Coins líq./h</span>
                                            <b>{fmtCurto(res.melhor.coinsLiqH)}</b>
                                        </div>
                                        <div className="hunt-kpi">
                                            <span>Abates/h</span>
                                            <b>{fmtInt(res.melhor.kph)}</b>
                                            <small>{res.melhor.ttk.toFixed(1).replace('.', ',')}s luta</small>
                                        </div>
                                    </div>

                                    {res.minhaHunt && (
                                        <div className="hunt-comp-atual num">
                                            <MapPin size={13} />
                                            <span>
                                                Sua hunt atual: <b>{res.minhaHunt.nome}</b> ({valorPrincipal(res.minhaHunt, op.objetivo)})
                                            </span>
                                            <span className="espaco" />
                                            {res.minhaHunt.slug === res.melhor.slug ? (
                                                <span className="estado e-ok">Você já está na melhor hunt</span>
                                            ) : ganhoPct != null ? (
                                                <span className={`estado ${ganhoPct > 0 ? 'e-ok' : 'e-carregando'}`}>
                                                    {ganhoPct > 0 ? `+${ganhoPct}% trocando para ${res.melhor.nome}` : `${ganhoPct}%`}
                                                </span>
                                            ) : null}
                                        </div>
                                    )}

                                    {res.bonus.itens.length > 0 && (
                                        <div className="hunt-bonus-chips">
                                            {res.bonus.itens.map((b) => (
                                                <span key={b.nome} className="hunt-chip">
                                                    {b.nome} ×{b.mult.toFixed(2).replace(/\.00$/, '')}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </section>
                    </div>

                    {/* Gaveta de Bônus, Bike, Pokébola e Sazonal */}
                    {mostrarBonus && (
                        <section className="cartao">
                            <h2 style={{ marginBottom: 10 }}>Bônus ativos, Bike, Pokébola e Evento</h2>
                            <div className="hunt-bonus-grid">
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Bicicleta</span>
                                    <select value={op.bike} onChange={(e) => mudarOp({ bike: e.target.value })} style={{ width: '100%' }}>
                                        {motor.bikes.map((b) => (
                                            <option key={b.id} value={b.id}>
                                                {b.rotulo}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Pokébola (captura / shiny)</span>
                                    <select
                                        value={op.bolaId ?? ''}
                                        onChange={(e) => mudarOp({ bolaId: e.target.value ? Number(e.target.value) : null })}
                                        style={{ width: '100%' }}
                                    >
                                        <option value="">Sem bola (só farm)</option>
                                        {motor.bolas.map((b) => (
                                            <option key={b.id} value={b.id}>
                                                {b.nome}
                                                {b.priceGold ? ` (${b.priceGold} 🪙)` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Ranking da Guild</span>
                                    <select value={op.guildPos} onChange={(e) => mudarOp({ guildPos: Number(e.target.value) })} style={{ width: '100%' }}>
                                        <option value={0}>Sem guild</option>
                                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
                                            <option key={p} value={p}>
                                                {p === 10 ? '10º+ (+1%)' : `${p}º (+${11 - p}%)`}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <label className="campo" style={{ margin: 0 }}>
                                    <span>Tipo do dia (sazonal)</span>
                                    <select value={op.tipoDoDia} onChange={(e) => mudarOp({ tipoDoDia: e.target.value })} style={{ width: '100%' }}>
                                        <option value="auto">Automático ({motor.servidor?.diaTipo ?? 'nenhum'})</option>
                                        <option value="">Desligado</option>
                                        {TIPOS_POKEMON.map((t) => (
                                            <option key={t} value={t}>
                                                {t}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            </div>

                            <div className="linha-opcoes" style={{ marginTop: 12 }}>
                                {(
                                    [
                                        ['vip', 'VIP (+50% XP)'],
                                        ['xpBoost', 'XP Boost (Treinador)'],
                                        ['xpBoostPokemon', 'XP Boost Pokémon'],
                                        ['lootBoost', 'Loot Boost (+40%)'],
                                        ['boostGuild', 'Boost da Guild (+10%)'],
                                        ['twitch', 'Live Twitch (+15%)'],
                                        ['kick', 'Live Kick (+15%)'],
                                        ['sacrificio', 'Sacrifício (+20%)'],
                                        ['captureBoost', 'Capture Boost (×2)'],
                                        ['shinyLure', 'Shiny Lure (×2)'],
                                        ['liveCaptura', 'Live com captura (+15%)'],
                                        ['atrasados', 'Boost dos Atrasados'],
                                        ['usarEventoServidor', 'Evento do servidor'],
                                        ['escudo', 'Escudo sazonal'],
                                    ] as const
                                ).map(([k, rot]) => (
                                    <label key={k} className="chave">
                                        <input type="checkbox" checked={!!op[k]} onChange={(e) => mudarOp({ [k]: e.target.checked })} />
                                        <i />
                                        <span>{rot}</span>
                                    </label>
                                ))}
                            </div>
                        </section>
                    )}

                    {/* Barra de critérios e filtros do ranking */}
                    <section className="cartao" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '12px 16px' }}>
                        <div className="segmentos">
                            {OBJETIVOS.map((o) => (
                                <button key={o.id} className={op.objetivo === o.id ? 'ativo' : ''} onClick={() => mudarOp({ objetivo: o.id })}>
                                    {o.rotulo}
                                </button>
                            ))}
                        </div>
                        <select value={op.regiao} onChange={(e) => mudarOp({ regiao: e.target.value })}>
                            <option value="">Todas as regiões</option>
                            {motor.regioes.map((r) => (
                                <option key={r} value={r}>
                                    {REGIOES_NOME[r] ?? r}
                                </option>
                            ))}
                        </select>
                        <input
                            placeholder="Buscar hunt ou espécie…"
                            value={op.busca ?? ''}
                            onChange={(e) => mudarOp({ busca: e.target.value })}
                            style={{ width: 200 }}
                        />
                        <span className="espaco" />
                        <label className="chave">
                            <input type="checkbox" checked={op.soLiberadas} onChange={(e) => mudarOp({ soLiberadas: e.target.checked })} />
                            <i />
                            <span>Só liberadas</span>
                        </label>
                        <label className="chave">
                            <input type="checkbox" checked={op.semMortes} onChange={(e) => mudarOp({ semMortes: e.target.checked })} />
                            <i />
                            <span>
                                <ShieldCheck size={13} style={{ verticalAlign: -2 }} /> Sem mortes
                            </span>
                        </label>
                        <label className="chave">
                            <input type="checkbox" checked={op.pocao} onChange={(e) => mudarOp({ pocao: e.target.checked })} />
                            <i />
                            <span>Poção auto</span>
                        </label>
                    </section>

                    {/* Tabela ranqueada */}
                    <section className="cartao">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <h2 style={{ margin: 0 }}>Ranking de Hunts</h2>
                            <span className="dica num">
                                {res ? `${res.linhas.length} de ${res.totalFiltradas} hunts (${res.ms} ms)` : ''}
                            </span>
                        </div>

                        {!res?.linhas.length ? (
                            <p className="dica">Nenhuma hunt para exibir.</p>
                        ) : (
                            <table className="tabela selecionavel">
                                <thead>
                                    <tr>
                                        <th style={{ width: 34 }}>#</th>
                                        <th>Hunt</th>
                                        <th>Nv</th>
                                        <th>XP Poké/h</th>
                                        <th>XP Trein/h</th>
                                        <th>Coins líq./h</th>
                                        <th>Abates/h</th>
                                        <th>TTK</th>
                                        <th>Shiny</th>
                                        <th>Risco</th>
                                    </tr>
                                </thead>
                                <tbody className="num">
                                    {res.linhas.map((l, idx) => {
                                        const aberta = abertaSlug === l.slug
                                        const risco = seloRisco(l)
                                        const ehAtual = op.minhaHunt === l.slug
                                        return (
                                            <Fragment key={l.slug}>
                                                <tr
                                                    className={`hunt-row ${idx === 0 ? 'top1' : ''} ${ehAtual ? 'atual' : ''}`}
                                                    onClick={() => setAbertaSlug(aberta ? null : l.slug)}
                                                >
                                                    <td className="t3">{idx + 1}</td>
                                                    <td>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                            {aberta ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                                            {l.especies[0] && <Sprite looktype={l.especies[0].looktype ?? undefined} speciesId={l.especies[0].id} tam={26} />}
                                                            <div>
                                                                <b>{l.nome}</b>
                                                                {ehAtual && <span className="hunt-tag-atual">Atual</span>}
                                                                <small className="t3" style={{ display: 'block', fontSize: 11 }}>
                                                                    {l.regiao ? (REGIOES_NOME[l.regiao] ?? l.regiao) : '—'}
                                                                    {l.melhorGolpe ? ` · ${l.melhorGolpe.nome} (${l.efetividade}×)` : ''}
                                                                </small>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td>{fmtInt(l.nivel)}</td>
                                                    <td className={op.objetivo === 'xp' ? 'calc-win' : ''}>
                                                        <b>{fmtCurto(l.xpPokemonH)}</b>
                                                    </td>
                                                    <td className={op.objetivo === 'xpTreinador' ? 'calc-win' : ''}>{fmtCurto(l.xpTreinadorH)}</td>
                                                    <td className={op.objetivo === 'coins' ? 'calc-win' : ''}>{fmtCurto(l.coinsLiqH)}</td>
                                                    <td>{fmtInt(l.kph)}</td>
                                                    <td>{l.ttk.toFixed(1).replace('.', ',')}s</td>
                                                    <td className={op.objetivo === 'shiny' ? 'calc-win' : ''}>{l.horasPorShiny ? fmtTempo(l.horasPorShiny) : '—'}</td>
                                                    <td>
                                                        <span className={`estado ${risco.classe}`} title={risco.detalhe}>
                                                            {risco.texto}
                                                        </span>
                                                    </td>
                                                </tr>
                                                {aberta && (
                                                    <tr className="hunt-det-row">
                                                        <td colSpan={10}>
                                                            <div className="hunt-det-grid">
                                                                <div>
                                                                    <small className="t3">Ritmo por abate</small>
                                                                    <b>{l.porAbate.toFixed(2).replace('.', ',')} s</b>
                                                                    <small className="dica">
                                                                        Luta {l.ttk.toFixed(1).replace('.', ',')}s · Andando {l.morto.toFixed(1).replace('.', ',')}s
                                                                    </small>
                                                                </div>
                                                                <div>
                                                                    <small className="t3">Risco detalhado</small>
                                                                    <b>{risco.texto}</b>
                                                                    <small className="dica">{risco.detalhe}</small>
                                                                </div>
                                                                <div>
                                                                    <small className="t3">Captura &amp; Shiny</small>
                                                                    <b>{l.capturasH > 0 ? `${l.capturasH.toFixed(1).replace('.', ',')}/h` : 'Sem bola'}</b>
                                                                    <small className="dica">
                                                                        {l.capturaChance > 0 ? `${(l.capturaChance * 100).toFixed(2)}% por bola` : 'Escolha uma bola em Bônus'}
                                                                    </small>
                                                                </div>
                                                                <div>
                                                                    <small className="t3">Drops / Pedras</small>
                                                                    <b>
                                                                        {l.fragOvoH > 0
                                                                            ? `${l.fragOvoH.toFixed(2).replace('.', ',')} frag ovo/h`
                                                                            : l.pedrasH[0]
                                                                                ? `${l.pedrasH[0].nome} (${l.pedrasH[0].h.toFixed(1)}/h)`
                                                                                : '—'}
                                                                    </b>
                                                                    <small className="dica">{l.notas.join(' · ')}</small>
                                                                </div>
                                                                <div>
                                                                    <small className="t3">{l.proxMarco ? `Até Nv. ${fmtInt(l.proxMarco)}` : 'Próximo marco'}</small>
                                                                    <b>{l.horasProxMarco ? fmtTempo(l.horasProxMarco) : '—'}</b>
                                                                    <small className="dica">
                                                                        Espécies: {l.especies.map((e) => `${e.nome} ${Math.round(e.w * 100)}%`).join(', ')}
                                                                    </small>
                                                                </div>
                                                                <div style={{ justifyContent: 'center' }}>
                                                                    <button
                                                                        className={ehAtual ? 'primario' : 'fantasma'}
                                                                        style={{ padding: '5px 10px', fontSize: 12 }}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation()
                                                                            mudarOp({ minhaHunt: ehAtual ? '' : l.slug })
                                                                        }}
                                                                    >
                                                                        <MapPin size={13} /> {ehAtual ? 'Minha hunt atual ✓' : 'Marcar como minha hunt'}
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </Fragment>
                                        )
                                    })}
                                </tbody>
                            </table>
                        )}
                    </section>
                </>
            )}
        </div>
    )
}
