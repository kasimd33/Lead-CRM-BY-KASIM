'use client'

import React, { useEffect, useState, type ReactNode, type RefObject } from 'react'
import { cx } from '@/lib/utils'

/**
 * Scroll-triggered reveal: children rise into place the first time the
 * referenced section enters the viewport. `animationNum` staggers siblings.
 */
export function TimelineAnimation({
  animationNum,
  timelineRef,
  className,
  children,
}: {
  animationNum: number
  timelineRef: RefObject<HTMLDivElement>
  className?: string
  children: ReactNode
}) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const root = timelineRef.current
    if (!root) {
      setVisible(true)
      return
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true)
          io.disconnect()
        }
      },
      { threshold: 0.12 }
    )
    io.observe(root)
    return () => io.disconnect()
  }, [timelineRef])

  return (
    <div
      className={cx(
        'transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0',
        className
      )}
      style={{ transitionDelay: `${Math.max(0, animationNum - 1) * 110}ms` }}
    >
      {children}
    </div>
  )
}
