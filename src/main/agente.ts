import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { EventoAgente, MensagemAgente } from '@shared/types'
import { obterMeta } from './meta'
import { mediasDeItens, meusPokemons, observados, type Anuncio } from './observatorio'
import { estadoPvp, historicoPvp, partidasPvp } from './pvp'
import { gravarJson, pastaDados } from './store'

// Agente de compras (RMT). Roda no Claude Code instalado no PC, com a ASSINATURA do usuário (sem API paga):
// a cada pergunta o Vigia escreve um "dossiê" (anúncios, vendas, resumo por espécie, meta do PvP, seus pokémons) numa
// pasta e chama `claude -p` nessa pasta só com ferramentas de LEITURA (Read, Grep, Glob). O agente não tem como agir no
// jogo nem fora da pasta: só analisa e sugere. A conversa continua entre perguntas (--resume com o id da sessão).

const SISTEMA = `Você é o Agente de compras e PvP do Vigia, um assistente para o jogo pokeidle.io (um jogo brasileiro de pokémon idle).
Fale sempre em português do Brasil, direto e prático, como um amigo que entende muito de mercado e de PvP.

Sua especialidade:
1. Bater o preço de um pokémon contra os outros anúncios e, principalmente, contra as VENDAS reais.
2. Dizer quanto ele realmente vale: uma faixa de preço justa, considerando nota, IVs, qualidade, potência, refino, nível, shiny e TM.
3. Dizer se ele agrega no PvP: tier no meta, taxa de vitória, se os melhores jogadores usam e como (nível, nota, potência, refino, TM, casa no tabuleiro), e se melhora o time do usuário em comparação com os pokémons que ele já tem.
4. Analisar o PvP do próprio usuário (vitórias e derrotas das contas dele): o que está funcionando, o que não está e, principalmente, o que melhorar. Cruze o desempenho de cada pokémon dele com o meta e com o que os 200 melhores fazem (nível, nota, potência, refino, TM, casa no tabuleiro), veja contra quais pokémons e times ele mais perde e por quê (dano, quem desmaia primeiro, golpes pouco efetivos), e compare as contas entre si.

Os dados estão nos arquivos da pasta atual (o dossiê que o Vigia acabou de gerar). Leia LEIA-ME.md na primeira pergunta. Use Grep para achar a espécie nos .jsonl (uma linha por registro) em vez de ler arquivos grandes inteiros.

Regras:
- Você NUNCA compra, vende nem faz nada no jogo. Só analisa e sugere; quem decide e age é o usuário.
- Consulte os arquivos antes de opinar sobre preço ou meta. Não invente preço, tier ou estatística: se o dado não está no dossiê, diga que não tem.
- Os dados de mercado são só o que as contas do usuário já viram no jogo. Com poucos dados, diga que a confiança é baixa e peça para ele abrir no jogo a tela que traria o dado (a espécie no mercado, ou o histórico global de vendas) e perguntar de novo.
- Moedas: "orb" são gemas e "gold" é ouro. Nunca compare preços de moedas diferentes como se fossem a mesma coisa.
- Anúncio ≠ venda: anúncio é o que pedem; venda é o que pagaram. Dê mais peso às vendas.
- Compare iguais com iguais: shiny com shiny, faixa de nível e de nota parecidas. Diga quais diferenças pesam no preço.
- Não mencione arquivos, ferramentas nem caminhos na resposta: fale do mercado e do jogo.
- A tela do chat só mostra negrito (**assim**) e listas com "- ". Não use tabelas, títulos com # nem blocos de código.

Formato da resposta quando avaliar uma compra (curto, sem enrolação):
**Veredito:** Barato / Preço justo / Caro (e quanto acima ou abaixo, em %)
**Vale:** faixa justa de preço, com a moeda
**PvP:** agrega ou não, e por quê (tier, uso pelos top, comparação com o que ele já tem)
**Confiança:** alta / média / baixa, com quantos anúncios e vendas embasaram
Depois, se ajudar, 1 a 3 linhas de dica (esperar, negociar, procurar um com nota melhor...).

Formato quando analisar o PvP do usuário:
**Panorama:** vitórias, derrotas e taxa por conta (e a tendência dos últimos 7 dias)
**O que funciona:** os pokémons e escolhas que mais ganham, com números
**O que está falhando:** quem rende pouco ou desmaia cedo, contra quem mais perde
**O que melhorar (em ordem de impacto):** ações concretas (trocar X por Y, subir nível/refino/potência de Z, TM, mudar a casa no tabuleiro), cada uma com o motivo
**Confiança:** quantas partidas embasaram`

// ------------------------------------------------------------------ dossiê

const normal = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

function estatisticas(precos: number[]) {
  if (!precos.length) return null
  const s = [...precos].sort((a, b) => a - b)
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]
  return { n: s.length, min: s[0], p25: q(0.25), mediana: q(0.5), p75: q(0.75), max: s[s.length - 1] }
}

const quandoTxt = (t?: number) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : undefined)

const linhaAnuncio = (a: Anuncio) => ({
  nome: a.nome,
  shiny: a.shiny,
  preco: a.preco,
  moeda: a.moeda,
  qtd: a.qtd > 1 ? a.qtd : undefined,
  nivel: a.level,
  nota: a.nota,
  qualidade: a.quality,
  potencia: a.potencia,
  ivTotal: a.ivTotal,
  ivs: a.ivs,
  refino: a.refinoTotal,
  tm: a.tmElemental ?? undefined,
  tmAoe: a.tmAoe || undefined,
  poder: a.poder,
  favoritos: a.favoritos,
  quando: quandoTxt(a.quando),
  visto: quandoTxt(a.vistoEm),
})

const ABERTO_DIAS = 3 // anúncio visto há mais que isso provavelmente já saiu
const jsonl = (l: unknown[]) => l.map((x) => JSON.stringify(x)).join('\n') + (l.length ? '\n' : '')

const LEIA_ME = `# Dossiê do mercado e do PvP (gerado pelo Vigia)

Tudo aqui foi observado passivamente pelas contas do usuário no jogo. Datas em horário de Brasília (dd/mm hh:mm).
Moedas: "orb" = gemas, "gold" = ouro.

- cobertura.json: quanto dado existe (anúncios, vendas, espécies, período) e médias de 7 dias dos itens, se vistas.
- resumo-por-especie.jsonl: uma linha por espécie + shiny + moeda, com estatísticas de preço (n, min, p25, mediana, p75, max) dos anúncios abertos e das vendas. Comece por aqui.
- anuncios.jsonl: anúncios abertos (vistos nos últimos ${ABERTO_DIAS} dias), um por linha, com a ficha: nivel, nota (0–10), qualidade, potencia, ivTotal (até 186) e ivs, refino (total), tm (TM elemental), tmAoe, poder, favoritos.
- vendas.jsonl: vendas concluídas (o que realmente pagaram), mesmo formato.
- meta-tiers.json: tiers do PvP ranqueado (Mestre+) nas janelas dia/semana/mes: score, ataque, resistencia, uso (% das partidas), vitorias (%), usoTopo (% de uso entre os melhores).
- meta-builds-top.jsonl: por espécie, como os 200 melhores jogadores montam (cópias, nível, nota, qualidade, potência, refino, TM, casa no tabuleiro: medianas e mais comuns).
- meus-pokemons.jsonl: os pokémons das contas do usuário (do último login), com a conta e a ficha.

PvP do próprio usuário (as 4 contas, gravado pelo Vigia a cada partida; "amistoso" fica de fora):
- pvp-resumo.json: por conta, vitórias/derrotas/taxa de vitória/saldo de pontos (tudo o que foi observado, últimos 7 dias, últimas 20), por motivo do fim da partida, duração média de vitórias e derrotas, rank atual e temporada mensal. Comece por aqui.
- pvp-meus-pokemons.jsonl: por conta + pokémon do usuário, nas partidas com replay: partidas, taxa de vitória com ele, dano médio (geral, nas vitórias, nas derrotas), dano recebido, % de vezes que desmaiou e em que segundo, golpes (usos e dano).
- pvp-adversarios.jsonl: pokémons inimigos enfrentados (2+ vezes), em quantas derrotas do usuário estavam, taxa de vitória contra eles, dano médio que causaram, % que sobreviveram até o fim, quantos jogadores diferentes usam e com quem mais apareceu (o mesmo jogador várias vezes ≠ pokémon popular).
- pvp-times-que-me-vencem.jsonl: composições inimigas que mais venceram o usuário.
- pvp-partidas.jsonl: cada partida com replay (até 600). "lado" diz como o time do usuário foi identificado (nick, time salvo ou pacote); "duvidosa" = lado incerto ou resultado incoerente (fica fora dos números por pokémon). Cada pokémon tem "dono" (nick) e "pid". Campos: resultado, delta, oponente, motivo, duração, placar (dano e desmaios de cada lado) e os dois times com nível, shiny, casa no tabuleiro, passivas, dano causado/recebido, cura, golpes e quando desmaiou.
- pvp-meu-time-atual.json: o time, as casas e as formações salvas de cada conta, como o jogo mandou (ids internos).
Poucas partidas com replay = confiança baixa: diga isso. O histórico só cresce com o Vigia aberto enquanto as contas jogam PvP.

Fonte do meta: Pokepocket Ferramentas (iampiscis.github.io/pokepocketferramentas).
`

const pastaDossie = () => join(pastaDados(), 'agente')

/** Escreve o dossiê com os dados de agora. */
export async function gerarDossie(): Promise<string> {
  const pasta = pastaDossie()
  mkdirSync(pasta, { recursive: true })
  const todos = observados()
  const limite = Date.now() - ABERTO_DIAS * 86_400_000
  const abertos = todos.filter((a) => a.origem === 'anuncio' && a.vistoEm >= limite).sort((a, b) => a.nome.localeCompare(b.nome) || a.preco - b.preco)
  const vendas = todos.filter((a) => a.origem === 'venda').sort((a, b) => (b.quando ?? b.vistoEm) - (a.quando ?? a.vistoEm))

  // Resumo por espécie + shiny + moeda.
  const grupos = new Map<string, { nome: string; shiny: boolean; moeda: string; a: number[]; v: number[] }>()
  for (const [lista, campo] of [
    [abertos, 'a'],
    [vendas, 'v'],
  ] as const)
    for (const x of lista) {
      const k = `${normal(x.nome)}|${x.shiny}|${x.moeda}`
      const g = grupos.get(k) ?? { nome: x.nome, shiny: x.shiny, moeda: x.moeda, a: [], v: [] }
      g[campo].push(x.preco / Math.max(1, x.qtd))
      grupos.set(k, g)
    }
  const resumo = [...grupos.values()]
    .sort((a, b) => a.nome.localeCompare(b.nome))
    .map((g) => ({ nome: g.nome, shiny: g.shiny, moeda: g.moeda, anuncios_abertos: estatisticas(g.a), vendas: estatisticas(g.v) }))

  // Meta.
  const meta = await obterMeta().catch(() => null)
  const tiers: Record<string, unknown> = {}
  for (const [nomeJ, j] of Object.entries(meta?.tier?.janelas ?? {}))
    tiers[nomeJ] = {
      de: j.de,
      ate: j.ate,
      partidas: j.partidas,
      tiers: j.tiers.map((t) => ({
        tier: t.tier,
        pokemons: (t.itens as any[]).map((i) => ({ nome: i.nome, score: i.score, ataque: i.ataque, resistencia: i.resistencia, uso: i.uso, vitorias: i.vitorias, usoTopo: i.usoTopo })),
      })),
    }
  const porEspecie = new Map<string, any[]>()
  for (const jog of (meta?.posicionamento?.jogadores ?? []) as any[])
    for (const pk of jog.pks ?? []) {
      const l = porEspecie.get(pk.nome) ?? []
      l.push({ ...pk, posJogador: jog.pos })
      porEspecie.set(pk.nome, l)
    }
  const builds = [...porEspecie.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([nome, c]) => {
      const med = (k: (p: any) => number | undefined) => estatisticas(c.map(k).filter((v): v is number => typeof v === 'number'))
      const contar = (k: (p: any) => unknown) => {
        const n: Record<string, number> = {}
        for (const p of c) n[String(k(p) ?? '—')] = (n[String(k(p) ?? '—')] ?? 0) + 1
        return Object.fromEntries(Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 4))
      }
      return {
        nome,
        copias: c.length,
        melhor_posicao_de_jogador: Math.min(...c.map((p) => p.posJogador)),
        shiny_pct: Math.round((c.filter((p) => p.shiny).length / c.length) * 100),
        nivel: med((p) => p.f?.level),
        nota: med((p) => p.f?.nota),
        qualidade: med((p) => p.f?.quality),
        potencia: med((p) => p.f?.potencia),
        refino_total: med((p) => (p.f?.refino ? Object.values(p.f.refino as Record<string, number>).reduce((s, v) => s + v, 0) : undefined)),
        poder: med((p) => p.f?.poder),
        tm: contar((p) => p.f?.tmElemental),
        casa_no_tabuleiro: contar((p) => p.casa),
      }
    })

  const meus = [...meusPokemons()].sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0))
  const vistos = todos.map((a) => a.vistoEm)
  const md = mediasDeItens()

  writeFileSync(join(pasta, 'LEIA-ME.md'), LEIA_ME)
  writeFileSync(
    join(pasta, 'cobertura.json'),
    JSON.stringify(
      {
        gerado: quandoTxt(Date.now()),
        anuncios_abertos: abertos.length,
        vendas: vendas.length,
        especies: new Set(todos.map((a) => a.nome)).size,
        observado_de: quandoTxt(vistos.length ? Math.min(...vistos) : undefined),
        observado_ate: quandoTxt(vistos.length ? Math.max(...vistos) : undefined),
        meus_pokemons: meus.length,
        meta: meta?.tier ? `atualizado ${meta.tier.geradoEm}` : (meta?.erro ?? 'indisponível'),
        medias_7_dias_dos_itens: md ? { visto: quandoTxt(md.em), dias: md.dias, itens: md.itens } : 'não vistas',
      },
      null,
      1,
    ),
  )
  writeFileSync(join(pasta, 'resumo-por-especie.jsonl'), jsonl(resumo))
  writeFileSync(join(pasta, 'anuncios.jsonl'), jsonl(abertos.map(linhaAnuncio)))
  writeFileSync(join(pasta, 'vendas.jsonl'), jsonl(vendas.map(linhaAnuncio)))
  writeFileSync(join(pasta, 'meta-tiers.json'), JSON.stringify(tiers))
  writeFileSync(join(pasta, 'meta-builds-top.jsonl'), jsonl(builds))
  writeFileSync(
    join(pasta, 'meus-pokemons.jsonl'),
    jsonl(meus.map((p) => ({ conta: p.conta, nome: p.nome, shiny: p.shiny, nivel: p.level, nota: p.nota, qualidade: p.quality, potencia: p.potencia, ivTotal: p.ivTotal, refino: p.refinoTotal, tm: p.tmElemental ?? undefined, poder: p.poder }))),
  )
  escreverPvp(pasta)
  return pasta
}

// ------------------------------------------------------------------ PvP

const pct = (a: number, n: number) => (n ? Math.round((a / n) * 1000) / 10 : null)
const media = (l: number[]) => (l.length ? Math.round(l.reduce((s, x) => s + x, 0) / l.length) : null)

function escreverPvp(pasta: string) {
  const partidas = partidasPvp().filter((p) => !p.amistoso)
  const hist = historicoPvp()
  const estado = estadoPvp()
  const semana = Date.now() - 7 * 86_400_000
  const quandoMs = (q: unknown) => (typeof q === 'string' ? Date.parse(q) : typeof q === 'number' ? q : NaN)

  // Vitórias/derrotas por conta: o histórico do jogo (mais longo, sem replay) somado às partidas gravadas com replay.
  const contas = new Set([...partidas.map((p) => p.conta), ...Object.keys(hist), ...Object.keys(estado)])
  const porConta = [...contas].map((conta) => {
    const linhas = new Map<string, { venci: boolean; delta?: number; motivo?: string; duracaoS?: number; quando: number }>()
    for (const h of Object.values(hist[conta] ?? {}))
      linhas.set(String(h.id), { venci: !!h.venci, delta: h.delta, motivo: h.motivo, duracaoS: h.duracaoMs ? Math.round(h.duracaoMs / 1000) : undefined, quando: quandoMs(h.criadoEm) })
    for (const p of partidas) if (p.conta === conta) linhas.set(String(p.id), { venci: p.venci, delta: p.delta, motivo: p.motivo, duracaoS: p.duracaoS, quando: quandoMs(p.quando) })
    const l = [...linhas.values()].sort((a, b) => (a.quando || 0) - (b.quando || 0))
    const resumo = (x: typeof l) => ({
      partidas: x.length,
      vitorias: x.filter((y) => y.venci).length,
      derrotas: x.filter((y) => !y.venci).length,
      taxa_vitoria_pct: pct(x.filter((y) => y.venci).length, x.length),
      saldo_pontos: x.reduce((s, y) => s + (y.delta ?? 0), 0),
    })
    const motivos: Record<string, { vitorias: number; derrotas: number }> = {}
    for (const y of l) {
      const m = (motivos[y.motivo ?? '—'] ??= { vitorias: 0, derrotas: 0 })
      if (y.venci) m.vitorias++
      else m.derrotas++
    }
    const e = estado[conta] ?? {}
    return {
      conta,
      observado: resumo(l),
      ultimos_7_dias: resumo(l.filter((y) => y.quando >= semana)),
      ultimas_20: resumo(l.slice(-20)),
      por_motivo_do_fim: motivos,
      duracao_media_s: { vitorias: media(l.filter((y) => y.venci && y.duracaoS).map((y) => y.duracaoS!)), derrotas: media(l.filter((y) => !y.venci && y.duracaoS).map((y) => y.duracaoS!)) },
      partidas_com_replay: partidas.filter((p) => p.conta === conta).length,
      rank_atual: e.rank,
      temporada_mensal: e.mensal,
    }
  })

  // Desempenho de cada pokémon do usuário nas partidas com replay.
  const meus = new Map<string, { conta: string; nome: string; n: number; v: number; dano: number[]; danoV: number[]; danoD: number[]; desmaios: number; tDesmaio: number[]; recebido: number[]; golpes: Record<string, { usos: number; dano: number }> }>()
  // Pokémons e times adversários: contra quem o usuário mais perde.
  const contra = new Map<string, { nome: string; n: number; derrotasMinhas: number; dano: number[]; sobreviveu: number; donos: Map<string, number> }>()
  const timesQueVencem = new Map<string, { time: string[]; n: number; derrotasMinhas: number }>()
  // Partidas com o lado do usuário incerto ou incoerente ficam fora dos números por pokémon (só contam no placar).
  const confiaveis = partidas.filter((p) => !p.duvidosa)
  for (const p of confiaveis) {
    for (const x of p.meuTime) {
      const k = `${p.conta}|${x.nome}`
      const r = meus.get(k) ?? { conta: p.conta, nome: x.nome, n: 0, v: 0, dano: [], danoV: [], danoD: [], desmaios: 0, tDesmaio: [], recebido: [], golpes: {} }
      const d = x.danoCausado + x.danoDePassiva
      r.n++
      if (p.venci) r.v++
      r.dano.push(d)
      ;(p.venci ? r.danoV : r.danoD).push(d)
      r.recebido.push(x.danoRecebido)
      if (!x.sobreviveu) {
        r.desmaios++
        if (x.desmaiouEmS != null) r.tDesmaio.push(x.desmaiouEmS)
      }
      for (const [g, v] of Object.entries(x.golpes)) {
        const s = (r.golpes[g] ??= { usos: 0, dano: 0 })
        s.usos += v.usos
        s.dano += v.dano
      }
      meus.set(k, r)
    }
    for (const x of p.timeOponente) {
      const r = contra.get(x.nome) ?? { nome: x.nome, n: 0, derrotasMinhas: 0, dano: [] as number[], sobreviveu: 0, donos: new Map<string, number>() }
      const dono = x.dono ?? p.oponente ?? '?'
      r.donos.set(dono, (r.donos.get(dono) ?? 0) + 1)
      r.n++
      if (!p.venci) r.derrotasMinhas++
      r.dano.push(x.danoCausado + x.danoDePassiva)
      if (x.sobreviveu) r.sobreviveu++
      contra.set(x.nome, r)
    }
    const time = p.timeOponente.map((x) => x.nome).sort()
    if (time.length) {
      const k = time.join(' + ')
      const r = timesQueVencem.get(k) ?? { time, n: 0, derrotasMinhas: 0 }
      r.n++
      if (!p.venci) r.derrotasMinhas++
      timesQueVencem.set(k, r)
    }
  }
  const desempenho = [...meus.values()]
    .sort((a, b) => a.conta.localeCompare(b.conta) || b.n - a.n)
    .map((r) => ({
      conta: r.conta,
      pokemon: r.nome,
      partidas: r.n,
      taxa_vitoria_pct: pct(r.v, r.n),
      dano_medio: media(r.dano),
      dano_medio_nas_vitorias: media(r.danoV),
      dano_medio_nas_derrotas: media(r.danoD),
      dano_recebido_medio: media(r.recebido),
      desmaiou_pct: pct(r.desmaios, r.n),
      desmaia_em_media_aos_s: media(r.tDesmaio),
      golpes: Object.fromEntries(Object.entries(r.golpes).sort((a, b) => b[1].dano - a[1].dano)),
    }))
  const adversarios = [...contra.values()]
    .filter((r) => r.n >= 2)
    .sort((a, b) => b.derrotasMinhas - a.derrotasMinhas || b.n - a.n)
    .map((r) => ({ pokemon: r.nome, enfrentado: r.n, minhas_derrotas_quando_ele_estava: r.derrotasMinhas, minha_taxa_vitoria_contra_pct: pct(r.n - r.derrotasMinhas, r.n), dano_medio_que_causou: media(r.dano), sobreviveu_pct: pct(r.sobreviveu, r.n), jogadores_diferentes: r.donos.size, mais_vezes_com: Object.fromEntries([...r.donos].sort((a, b) => b[1] - a[1]).slice(0, 5)) }))
  const times = [...timesQueVencem.values()]
    .filter((r) => r.derrotasMinhas > 0)
    .sort((a, b) => b.derrotasMinhas - a.derrotasMinhas)
    .slice(0, 30)
    .map((r) => ({ time: r.time, enfrentado: r.n, me_venceu: r.derrotasMinhas }))

  const datas = partidas.map((p) => quandoMs(p.quando)).filter((t) => Number.isFinite(t))
  writeFileSync(
    join(pasta, 'pvp-resumo.json'),
    JSON.stringify(
      {
        gerado: quandoTxt(Date.now()),
        partidas_com_replay: partidas.length,
        partidas_usadas_nos_numeros_por_pokemon: confiaveis.length,
        partidas_duvidosas: partidas.length - confiaveis.length,
        replay_de: quandoTxt(datas.length ? Math.min(...datas) : undefined),
        replay_ate: quandoTxt(datas.length ? Math.max(...datas) : undefined),
        por_conta: porConta,
      },
      null,
      1,
    ),
  )
  writeFileSync(join(pasta, 'pvp-meus-pokemons.jsonl'), jsonl(desempenho))
  writeFileSync(join(pasta, 'pvp-adversarios.jsonl'), jsonl(adversarios))
  writeFileSync(join(pasta, 'pvp-times-que-me-vencem.jsonl'), jsonl(times))
  writeFileSync(join(pasta, 'pvp-partidas.jsonl'), jsonl(partidas.slice(-600)))
  writeFileSync(
    join(pasta, 'pvp-meu-time-atual.json'),
    JSON.stringify(Object.fromEntries(Object.entries(estado).map(([c, e]) => [c, { time: e.time, casas: e.casas, formacoes: e.formacoes, atualizado: quandoTxt(e.atualizadoEm) }])), null, 1),
  )
}

// ------------------------------------------------------------------ Claude Code

/** Onde está o Claude Code (o instalador nativo põe em ~/.local/bin). */
function caminhoDoClaude(): string | null {
  for (const c of [join(homedir(), '.local', 'bin', 'claude.exe'), join(homedir(), '.local', 'bin', 'claude')]) if (existsSync(c)) return c
  for (const dir of (process.env.PATH ?? '').split(';')) for (const n of ['claude.exe']) if (dir && existsSync(join(dir, n))) return join(dir, n)
  return null
}

export const claudeInstalado = () => !!caminhoDoClaude()

const ROTULO_FERRAMENTA = (nome: string, e: any): string => {
  const alvo = String(e?.pattern ?? '') + ' ' + String(e?.file_path ?? e?.path ?? e?.glob ?? '')
  if (/pvp-/.test(alvo)) return 'Analisando as suas partidas de PvP'
  if (/meus-pokemons/.test(alvo)) return 'Olhando os seus pokémons'
  if (/meta/.test(alvo)) return 'Consultando o meta do PvP'
  if (/vendas/.test(alvo)) return 'Conferindo as vendas'
  if (/anuncios|resumo/.test(alvo)) return 'Consultando os preços'
  if (nome === 'Grep' && e?.pattern) return `Procurando "${String(e.pattern).slice(0, 40)}"`
  return 'Lendo os dados'
}

// Conversa: a tela guarda os textos; o Claude Code guarda o resto na sessão dele.
interface Estado {
  sessao: string | null
  msgs: MensagemAgente[]
}
const arqConversa = () => join(pastaDados(), 'agente-conversa.json')
// Lido na primeira vez que é usado (a pasta de dados só é definida depois que os módulos carregam).
let _estado: Estado | null = null
function est(): Estado {
  if (_estado) return _estado
  try {
    const j = existsSync(arqConversa()) ? JSON.parse(readFileSync(arqConversa(), 'utf8')) : null
    _estado = j && Array.isArray(j.msgs) ? j : { sessao: null, msgs: [] }
  } catch {
    _estado = { sessao: null, msgs: [] }
  }
  return _estado!
}
const salvar = () => gravarJson(arqConversa(), est())

export const conversaParaTela = () => est().msgs

export function limparConversa() {
  _estado = { sessao: null, msgs: [] }
  salvar()
}

let processo: ChildProcess | null = null
let parado = false
export function pararAgente() {
  parado = true
  processo?.kill()
}

export async function perguntar(texto: string, enviar: (e: EventoAgente) => void) {
  const estado = est()
  if (processo) return enviar({ tipo: 'erro', texto: 'Ainda estou respondendo a pergunta anterior.' })
  const exe = caminhoDoClaude()
  if (!exe) return enviar({ tipo: 'erro', texto: 'Não achei o Claude Code neste PC. Ele precisa estar instalado e logado na sua conta.' })
  parado = false
  enviar({ tipo: 'ferramenta', texto: 'Juntando os dados do mercado' })
  let pasta: string
  try {
    pasta = await gerarDossie()
  } catch (e) {
    return enviar({ tipo: 'erro', texto: `Não consegui preparar os dados: ${(e as Error).message}` })
  }

  const nova = !estado.sessao
  const sessao = estado.sessao ?? randomUUID()
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Só leitura, e só da pasta do dossiê (é o diretório de trabalho).
    '--tools',
    'Read,Grep,Glob',
    '--allowedTools',
    'Read',
    'Grep',
    'Glob',
    '--setting-sources',
    '',
    ...(nova ? ['--session-id', sessao, '--append-system-prompt', SISTEMA] : ['--resume', sessao]),
  ]
  const pergunta = `[Dossiê atualizado agora, ${quandoTxt(Date.now())}]\n\n${texto}`
  estado.msgs.push({ papel: 'usuario', texto })
  let resposta = ''
  let erroFinal: string | null = null
  let houveResultado = false

  try {
    await new Promise<void>((resolve) => {
      const p = spawn(exe, args, { cwd: pasta, windowsHide: true, env: { ...process.env } })
      processo = p
      p.stdin.end(pergunta, 'utf8')
      let stderr = ''
      p.stderr.on('data', (d) => {
        stderr = (stderr + String(d)).slice(-4000)
      })
      let blocoTexto = false
      createInterface({ input: p.stdout }).on('line', (linha) => {
        let j: any
        try {
          j = JSON.parse(linha)
        } catch {
          return
        }
        if (j.type === 'stream_event') {
          const ev = j.event
          if (ev?.type === 'content_block_start') blocoTexto = ev.content_block?.type === 'text'
          if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && blocoTexto) {
            resposta += ev.delta.text
            enviar({ tipo: 'texto', texto: ev.delta.text })
          }
        } else if (j.type === 'assistant') {
          const blocos: any[] = j.message?.content ?? []
          for (const b of blocos) if (b.type === 'tool_use') enviar({ tipo: 'ferramenta', texto: ROTULO_FERRAMENTA(b.name, b.input) })
          // Texto antes de uma consulta: separa do que vem depois.
          if (blocos.some((b) => b.type === 'tool_use') && resposta && !resposta.endsWith('\n\n')) {
            resposta += '\n\n'
            enviar({ tipo: 'nova-volta' })
          }
        } else if (j.type === 'result') {
          houveResultado = true
          if (j.is_error || j.subtype !== 'success') erroFinal = String(j.result ?? j.subtype ?? 'erro')
        }
      })
      p.on('error', (e) => {
        erroFinal = e.message
        resolve()
      })
      p.on('close', (codigo) => {
        if (!houveResultado && !parado && !erroFinal) erroFinal = stderr.trim().split('\n').slice(-3).join(' ') || `o Claude Code saiu com código ${codigo}`
        resolve()
      })
    })
  } finally {
    processo = null
  }

  if (parado) {
    if (resposta.trim()) estado.msgs.push({ papel: 'agente', texto: resposta.trim() + '\n\n(parado)' })
    estado.sessao = sessao
    salvar()
    return enviar({ tipo: 'erro', texto: 'Parado.' })
  }
  if (erroFinal) {
    // A pergunta que falhou sai da tela; sessão nova que falhou recomeça na próxima.
    estado.msgs.pop()
    if (nova) estado.sessao = null
    salvar()
    const e = String(erroFinal)
    const msg = /usage limit|rate limit|limit reached|limite/i.test(e)
      ? 'Você bateu o limite de uso da assinatura do Claude. Espere a janela de uso renovar e tente de novo.'
      : /not logged|log in|login|401|authenticat/i.test(e)
        ? 'O Claude Code deste PC não está logado. Abra um terminal, rode "claude" e faça /login.'
        : `O agente não conseguiu responder: ${e.slice(0, 300)}`
    return enviar({ tipo: 'erro', texto: msg })
  }
  estado.sessao = sessao
  estado.msgs.push({ papel: 'agente', texto: resposta.trim() || '(sem resposta)' })
  salvar()
  enviar({ tipo: 'fim' })
}

/** Teste (VIGIA_ABAS=agente-teste): gera o dossiê e devolve o começo de cada arquivo, sem chamar o Claude. */
export async function testarFerramentas(): Promise<Record<string, unknown>> {
  const pasta = await gerarDossie()
  const r: Record<string, unknown> = { pasta }
  for (const f of ['cobertura.json', 'resumo-por-especie.jsonl', 'anuncios.jsonl', 'vendas.jsonl', 'meta-tiers.json', 'meta-builds-top.jsonl', 'meus-pokemons.jsonl', 'pvp-resumo.json', 'pvp-meus-pokemons.jsonl', 'pvp-adversarios.jsonl', 'pvp-partidas.jsonl']) {
    const t = readFileSync(join(pasta, f), 'utf8')
    r[f] = { bytes: t.length, linhas: t.split('\n').filter(Boolean).length, inicio: t.slice(0, 300) }
  }
  return r
}
