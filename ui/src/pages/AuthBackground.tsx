import { useEffect, useRef } from 'react'

const COLS = 160
const ROWS = 50
const SPACING = 0.065

// From wave trough to crest: blue, teal, gold.
const palettes = {
  dark: ['#2563eb', '#22d3ee', '#fbbf24'],
  light: ['#1d4ed8', '#0891b2', '#d97706'],
}

/** A field of dots seen in perspective, moving like slow waves. */
export function AuthBackground() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const dark = matchMedia('(prefers-color-scheme: dark)')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const target = { x: 0, y: 0 }
    const view = { x: 0, y: 0 }
    let width = 0
    let height = 0
    let frame = 0

    const draw = (time: number) => {
      const t = time / 1000
      const colors = dark.matches ? palettes.dark : palettes.light
      view.x += (target.x - view.x) * 0.04
      view.y += (target.y - view.y) * 0.04
      ctx.clearRect(0, 0, width, height)

      const unit = Math.max(width, 900) * 0.6
      const horizon = height * (0.3 - view.y * 0.04)
      for (let row = ROWS - 1; row >= 0; row--) {
        const z = 1 + row * 0.1
        const scale = 1 / z
        const fade = 1 - row / ROWS
        for (let col = 0; col < COLS; col++) {
          const x = (col - (COLS - 1) / 2) * SPACING
          const sx = width / 2 + (x - view.x * 0.15) * unit * scale
          if (sx < -4 || sx > width + 4) continue
          const wave = (Math.sin(x * 2.2 + t * 0.7) + Math.sin(z * 2.6 - t * 0.9) + Math.sin((x + z) * 1.5 + t * 0.5)) / 3
          const sy = horizon + (height * 0.68 - wave * height * 0.24) * scale
          const size = 5 * scale + 0.5
          ctx.globalAlpha = 0.2 + fade * 0.8
          ctx.fillStyle = colors[wave > 0.5 ? 2 : wave > -0.05 ? 1 : 0]
          if (size < 2) {
            ctx.fillRect(sx, sy, size, size)
            continue
          }
          ctx.beginPath()
          ctx.arc(sx, sy, size / 2, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    const loop = (time: number) => {
      draw(time)
      frame = requestAnimationFrame(loop)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      if (reduced.matches) draw(0)
      else frame = requestAnimationFrame(loop)
    }
    const resize = () => {
      const ratio = Math.min(devicePixelRatio, 2)
      width = innerWidth
      height = innerHeight
      canvas.width = width * ratio
      canvas.height = height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      start()
    }
    const onMove = (e: PointerEvent) => {
      target.x = (e.clientX / width) * 2 - 1
      target.y = (e.clientY / height) * 2 - 1
    }

    resize()
    addEventListener('resize', resize)
    addEventListener('pointermove', onMove)
    dark.addEventListener('change', start)
    reduced.addEventListener('change', start)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resize)
      removeEventListener('pointermove', onMove)
      dark.removeEventListener('change', start)
      reduced.removeEventListener('change', start)
    }
  }, [])

  return <canvas ref={ref} className="auth-background" aria-hidden="true" />
}
