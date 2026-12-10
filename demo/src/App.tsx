// The home page: the carousel and the card, every value tuned in tuned.ts.
import { useEffect, useState } from 'react'
import { Carousel } from './scene/Carousel'
import { Card } from './scene/Card'
import { useCard, useCarousel } from './tuned'
import { startTour } from './tour'

export function App() {
  const carousel = useCarousel()
  const card = useCard()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    document.fonts.load('700 100px "Inter Variable"').then(() => setReady(true))
    startTour()
  }, [])
  return (
    <div className="stage">
      <div className="brand">mini-editor</div>
      {ready && <Carousel v={carousel} editable />}
      <Card v={card} count={carousel.count} />
    </div>
  )
}
