import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Plataforma } from '@shared/types'
import { canalDoLink } from '@shared/lives'

// "Importar do IdleDeck": descobre as lives que você assistia lá. Lê só as abas salvas, os canais fixos e o
// histórico dos perfis de live (twitch/kick). NÃO lê os arquivos de contas/tokens do IdleDeck.
export function livesDoIdleDeck(): { plataforma: Plataforma; canal: string }[] {
  const base = join(process.env.LOCALAPPDATA ?? '', 'WebDeckAI')
  if (!existsSync(base)) return []
  const achados = new Map<string, { plataforma: Plataforma; canal: string }>()
  const anotar = (url: string, so?: Plataforma) => {
    const c = canalDoLink(url)
    if (c && (!so || c.plataforma === so)) achados.set(`${c.plataforma}:${c.canal}`, c)
  }
  const lerJson = (arquivo: string) => {
    try {
      return JSON.parse(readFileSync(join(base, arquivo), 'utf8'))
    } catch {
      return null
    }
  }
  for (const aba of lerJson('tabs.json') ?? []) if (typeof aba?.Url === 'string') anotar(aba.Url)
  for (const c of lerJson('streaming.json')?.Channels ?? [])
    if (c?.Channel && (c.Platform === 'twitch' || c.Platform === 'kick')) anotar(c.Platform === 'twitch' ? `https://www.twitch.tv/${c.Channel}` : `https://kick.com/${c.Channel}`)
  // Histórico dos perfis de live (SQLite): lido numa cópia temporária, só a tabela de endereços.
  for (const p of ['twitch', 'kick'] as const) {
    const arq = join(base, 'profiles', p, 'EBWebView', 'Default', 'History')
    if (!existsSync(arq)) continue
    const copia = join(tmpdir(), `vigia-idledeck-${p}-${Date.now()}.db`)
    try {
      copyFileSync(arq, copia)
      const db = new DatabaseSync(copia, { readOnly: true })
      try {
        const linhas = db.prepare("select url from urls where url like 'https://%twitch.tv/%' or url like 'https://%kick.com/%'").all() as { url: string }[]
        for (const { url } of linhas) anotar(url, p)
      } finally {
        db.close()
      }
    } catch {
      /* arquivo em uso ou formato diferente */
    } finally {
      rmSync(copia, { force: true })
    }
  }
  return [...achados.values()]
}
