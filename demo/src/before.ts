// The stiff defaults everyone starts with: a straight line, linear easing, an overdamped spring.
import { bezier, camera, path, spring } from '@qbeka/mini-editor'

export const BEFORE = {
  carousel: {
    path: path([[-6, 0, 0], [-2, 0, 0], [2, 0, 0], [6, 0, 0]]),
    speed: 0.02,
    count: 40,
    size: 1,
    camera: camera({ position: [0, 0.6, 9], target: [0, -0.6, 0], fov: 35 }),
  },
  card: {
    spring: spring({ stiffness: 1000, damping: 120 }),
    ease: bezier(0, 0, 1, 1),
    radius: 4,
    tint: '#e9e7e1',
  },
}
