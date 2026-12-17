'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { cx } from '@/lib/utils'

export interface ChartPoint {
  label: string
  value: number
}

/** Catmull-Rom → cubic bezier: a smooth line through every point. */
function smoothPath(pts: [number, number][]): string {
  if (pts.length < 2) return ''
  let d = `M ${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!
    const p1 = pts[i]!
    const p2 = pts[i + 1]!
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`
  }
  return d
}

/**
 * Area chart that reveals itself left-to-right (clip-path wipe) the first
 * time it scrolls into view. Hover for a point tooltip.
 */
export function ClippedAreaChart({
  data,
  height = 280,
  className,
  ariaLabel = 'Trend over time',
}: {
  data: ChartPoint[]
  height?: number
  className?: string
  ariaLabel?: string
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(false)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setInView(true)
          io.disconnect()
        }
      },
      { threshold: 0.2 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const W = 660
  const H = height
  const padL = 36
  const padR = 12
  const padT = 16
  const padB = 28
  const max = useMemo(() => Math.max(1, ...data.map((d) => d.value)) * 1.08, [data])

  const pts = useMemo(
    () =>
      data.map((d, i) => {
        const x = padL + (data.length === 1 ? 0 : (i / (data.length - 1)) * (W - padL - padR))
        const y = padT + (1 - d.value / max) * (H - padT - padB)
        return [x, y] as [number, number]
      }),
    [data, max, H]
  )

  const line = smoothPath(pts)
  const last = pts[pts.length - 1]
  const first = pts[0]
  const area =
    pts.length > 1 ? `${line} L ${last![0].toFixed(1)} ${H - padB} L ${first![0].toFixed(1)} ${H - padB} Z` : ''

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * W
    let best = 0
    let bestD = Infinity
    pts.forEach(([px], i) => {
      const d = Math.abs(px - x)
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    setHover(best)
  }

  const hp = hover !== null ? pts[hover] : null
  const hd = hover !== null ? data[hover] : null

  return (
    <div ref={wrapRef} className={cx('relative', className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height }}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id="as-area-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3E63DD" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3E63DD" stopOpacity="0.02" />
          </linearGradient>
          <clipPath id="as-clip">
            <rect
              x="0"
              y="0"
              width={inView ? W : 0}
              height={H}
              style={{ transition: 'width 1.4s cubic-bezier(0.16,1,0.3,1)' }}
            />
          </clipPath>
        </defs>

        {/* grid + y labels */}
        {Array.from({ length: 5 }, (_, i) => {
          const y = padT + (i / 4) * (H - padT - padB)
          const v = Math.round(max * (1 - i / 4))
          return (
            <g key={i}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                stroke="currentColor"
                className="text-zinc-200"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
              <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="10" className="fill-zinc-400">
                {v}
              </text>
            </g>
          )
        })}

        {/* the wipe reveal */}
        <g clipPath="url(#as-clip)">
          <path d={area} fill="url(#as-area-fill)" />
          <path d={line} fill="none" stroke="#3E63DD" strokeWidth="2" strokeLinecap="round" />
        </g>

        {/* x labels */}
        {data.map((d, i) => {
          if (data.length > 10 && i % 2 === 1) return null
          return (
            <text
              key={i}
              x={pts[i]![0]}
              y={H - 8}
              textAnchor="middle"
              fontSize="10"
              className={cx('fill-zinc-400 transition-colors', hover === i && 'fill-zinc-900 font-semibold')}
            >
              {d.label}
            </text>
          )
        })}

        {/* hover marker */}
        {hp && hd && (
          <g>
            <line x1={hp[0]} x2={hp[0]} y1={padT} y2={H - padB} stroke="#3E63DD" strokeOpacity="0.25" strokeWidth="1" />
            <circle cx={hp[0]} cy={hp[1]} r="4.5" fill="#fff" stroke="#3E63DD" strokeWidth="2" />
          </g>
        )}
      </svg>

      {/* tooltip */}
      {hp && hd && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-white shadow-pop"
          style={{ left: `${(hp[0] / W) * 100}%`, top: `${(hp[1] / H) * height - 10}px` }}
          aria-hidden="true"
        >
          <span className="font-semibold">{hd.value}</span>
          <span className="opacity-60"> · {hd.label}</span>
        </div>
      )}
    </div>
  )
}
