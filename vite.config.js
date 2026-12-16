import { cp, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [{
    name: 'copy-polytrack-training-assets',
    apply: 'build',
    async closeBundle() {
      const outputTraining = resolve('dist/training')
      await mkdir(outputTraining, { recursive: true })
      await cp(resolve('fonts'), resolve('dist/fonts'), { recursive: true })
      await cp(resolve('training/web'), resolve(outputTraining, 'web'), { recursive: true })
      await cp(resolve('training/dashboard'), resolve(outputTraining, 'dashboard'), { recursive: true })
      const checkpoints = resolve('training/checkpoints')
      if (existsSync(checkpoints)) {
        await cp(checkpoints, resolve(outputTraining, 'checkpoints'), { recursive: true })
      }
    }
  }]
})