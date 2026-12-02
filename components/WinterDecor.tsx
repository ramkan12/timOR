'use client'

import { useId } from 'react'
import { isWinter } from '@/lib/season'

// Winter scene (Dec 1 – Mar 20): glittery pastel snow hills, little pine trees and gentle
// falling snow. "Day" (white sky) while awake, "night" (navy starry sky) while asleep.
// Purely decorative; sits behind panel content like the other seasonal decor.

// Deterministic pseudo-random so server/client and re-renders always agree
function rand(seed: number) {
  const x = Math.sin(seed * 9301 + 49297) * 233280
  return x - Math.floor(x)
}

const SNOW = Array.from({ length: 26 }, (_, i) => ({
  left: rand(i + 1) * 100,
  size: 2 + rand(i + 50) * 4,
  duration: 14 + rand(i + 100) * 14,
  delay: -rand(i + 150) * 28,
  drift: (rand(i + 200) - 0.5) * 40,
}))

function Snowfall({ count, night }: { count: number; night: boolean }) {
  return (
    <>
      {SNOW.slice(0, count).map((f, i) => (
        <span
          key={i}
          className={`absolute top-0 rounded-full ${night ? 'bg-white/80' : 'bg-stone-400/45'}`}
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            ['--drift' as string]: `${f.drift}px`,
            animation: `snow-fall ${f.duration}s linear ${f.delay}s infinite`,
          }}
        />
      ))}
    </>
  )
}

// Glitter: a tile of tiny dots laid over the hills and solid trees
function GlitterPattern({ id, night }: { id: string; night: boolean }) {
  const dots = Array.from({ length: 40 }, (_, i) => ({ x: rand(i + 300) * 24, y: rand(i + 400) * 24, r: 0.3 + rand(i + 500) * 0.6, o: 0.35 + rand(i + 600) * 0.6 }))
  return (
    <pattern id={id} width="24" height="24" patternUnits="userSpaceOnUse">
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={i % 3 === 0 ? (night ? '#9fc3cf' : '#b8a99a') : '#ffffff'} opacity={d.o} />
      ))}
    </pattern>
  )
}

function SnowHills({ night }: { night: boolean }) {
  const uid = useId().replace(/:/g, '')
  const back = `hb${uid}`, front = `hf${uid}`, glitter = `gl${uid}`
  return (
    <svg viewBox="0 0 1000 300" preserveAspectRatio="none" className="absolute bottom-0 left-0 h-full w-full">
      <defs>
        <linearGradient id={back} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor={night ? '#b6c1cf' : '#e2c9d6'} />
          <stop offset="0.55" stopColor={night ? '#93b0bd' : '#bcd9da'} />
          <stop offset="1" stopColor={night ? '#a9b6c1' : '#dccbc0'} />
        </linearGradient>
        <linearGradient id={front} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor={night ? '#dde3ea' : '#efe4ea'} />
          <stop offset="0.5" stopColor={night ? '#bccbd3' : '#cfe2e1'} />
          <stop offset="1" stopColor={night ? '#b3bbc4' : '#d2c6bb'} />
        </linearGradient>
        <GlitterPattern id={glitter} night={night} />
      </defs>
      <path d="M0 110 C 180 55, 340 85, 520 105 S 850 150, 1000 95 L1000 300 L0 300 Z" fill={`url(#${back})`} />
      <path d="M0 110 C 180 55, 340 85, 520 105 S 850 150, 1000 95 L1000 300 L0 300 Z" fill={`url(#${glitter})`} />
      <path d="M0 200 C 240 150, 450 235, 660 200 S 900 160, 1000 185 L1000 300 L0 300 Z" fill={`url(#${front})`} />
      <path d="M0 200 C 240 150, 450 235, 660 200 S 900 160, 1000 185 L1000 300 L0 300 Z" fill={`url(#${glitter})`} />
    </svg>
  )
}

// A glittery solid pine, or a line-drawn sketchy pine
function Pine({ kind, className, night }: { kind: 'solid' | 'line'; className: string; night: boolean }) {
  const uid = useId().replace(/:/g, '')
  if (kind === 'solid') {
    return (
      <svg viewBox="0 0 40 110" className={`absolute ${className}`}>
        <defs><GlitterPattern id={`pg${uid}`} night={night} /></defs>
        <path d="M20 0 C 24 30, 34 70, 38 96 L2 96 C 6 70, 16 30, 20 0 Z" fill={night ? '#d3d9df' : '#d8cfc3'} />
        <path d="M20 0 C 24 30, 34 70, 38 96 L2 96 C 6 70, 16 30, 20 0 Z" fill={`url(#pg${uid})`} />
        <rect x="18.5" y="94" width="3" height="16" fill={night ? '#b9c0c7' : '#c4b8a9'} />
      </svg>
    )
  }
  const color = night ? '#c9b79c' : '#b99d7c'
  const branches = Array.from({ length: 9 }, (_, i) => 12 + i * 10)
  return (
    <svg viewBox="0 0 40 110" className={`absolute ${className}`} fill="none" stroke={color} strokeWidth={1.4} strokeLinecap="round">
      <path d="M20 4 L20 110" />
      {branches.map((y, i) => {
        const w = 4 + i * 1.7
        return <path key={y} d={`M20 ${y} L${20 - w} ${y + 7} M20 ${y} L${20 + w} ${y + 7}`} />
      })}
    </svg>
  )
}

export default function WinterDecor({ variant, isSleeping = false }: { variant: 'landing' | 'panel'; isSleeping?: boolean }) {
  if (!isWinter()) return null
  const night = isSleeping
  const landing = variant === 'landing'
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none">
      <Snowfall count={landing ? 26 : 14} night={night} />
      <div className={`absolute inset-x-0 bottom-0 ${landing ? 'h-[34%]' : 'h-[26%]'}`}>
        <SnowHills night={night} />
        {/* Trees stand on the back hill, left and right, like the reference */}
        <Pine kind="solid" night={night} className={landing ? 'left-[5%] bottom-[52%] h-28 w-10' : 'left-[4%] bottom-[54%] h-16 w-6'} />
        <Pine kind="line" night={night} className={landing ? 'left-[9%] bottom-[50%] h-24 w-10' : 'left-[9%] bottom-[52%] h-14 w-6'} />
        <Pine kind="line" night={night} className={landing ? 'right-[11%] bottom-[38%] h-24 w-10' : 'right-[12%] bottom-[40%] h-12 w-5'} />
        <Pine kind="solid" night={night} className={landing ? 'right-[6%] bottom-[40%] h-32 w-12' : 'right-[5%] bottom-[42%] h-[4.5rem] w-7'} />
        {landing && (
          <>
            <Pine kind="line" night={night} className="left-[16%] bottom-[6%] h-20 w-9 opacity-90" />
            <Pine kind="solid" night={night} className="left-[21%] bottom-[8%] h-24 w-9 opacity-90" />
          </>
        )}
      </div>
    </div>
  )
}
