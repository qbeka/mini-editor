// Every value here is tuned in the browser with mini-editor and saved back into this file.
import { bezier, camera, path, spring, tune } from '@qbeka/mini-editor'

export function useCarousel() {
  return {
    path: tune('carousel.path', path([
      [7, 3.2, -16],
      [3.2, 1.8, -8.5],
      [-1.2, 0.6, -3.5],
      [-3, 0, 0.5],
      [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289],
      [3.2, -0.8, 2.2],
    ])),
    speed: tune('carousel.speed', 0.015, { min: -0.1, max: 0.1, step: 0.001 }),
    count: tune('carousel.count', 64, { min: 8, max: 96, step: 1 }),
    size: tune('carousel.size', 0.9, { min: 0.4, max: 2 }),
    camera: tune('carousel.camera', camera({ position: [0, 1.2, 9], target: [0, 0, 0], fov: 35 })),
  }
}

export function useCard() {
  return {
    spring: tune('card.spring', spring({ stiffness: 240, damping: 19 })),
    ease: tune('card.ease', bezier(0.16, 1, 0.3, 1)),
    radius: tune('card.radius', 16, { min: 0, max: 32, step: 1 }),
    tint: tune('card.tint', '#ffffff'),
  }
}
