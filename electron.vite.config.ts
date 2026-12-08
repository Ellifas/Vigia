import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const alias = { '@shared': resolve('src/shared') }
// VIGIA_OUT=out-teste compila numa pasta separada (para testar sem mexer no app que está aberto).
const saida = process.env.VIGIA_OUT ?? 'out'

export default defineConfig({
  main: { resolve: { alias }, build: { outDir: `${saida}/main` } },
  preload: { resolve: { alias }, build: { outDir: `${saida}/preload` } },
  renderer: { plugins: [react()], resolve: { alias }, build: { outDir: `${saida}/renderer` } },
})
