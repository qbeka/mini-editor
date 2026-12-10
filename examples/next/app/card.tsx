'use client'
import { useState } from 'react'
import { motion } from 'motion/react'
import { bezier, spring, tune } from '@qbeka/mini-editor'

export function Card() {
  const [key, setKey] = useState(0)
  const transition = tune('card.spring', spring({ stiffness: 300, damping: 30 }))
  const ease = tune('card.ease', bezier(0.16, 1, 0.3, 1))
  const radius = tune('card.radius', 12, { min: 0, max: 32 })
  const tint = tune('card.tint', '#f4f1ea')
  return (
    <>
      <motion.div
        key={key}
        className="card"
        data-testid="card"
        initial={{ opacity: 0, y: 24, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ ...transition, opacity: { duration: 0.24, ease } }}
        style={{ borderRadius: radius, background: tint }}
      >
        <h2>Invoice 0142</h2>
        <p>$4,280.00</p>
      </motion.div>
      <button onClick={() => setKey((k) => k + 1)}>Replay</button>
    </>
  )
}
