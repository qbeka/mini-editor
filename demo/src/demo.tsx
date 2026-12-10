import { FILM_MODE } from './mode'
import '@fontsource-variable/inter'
import '@fontsource/geist-mono/400.css'
import './styles.css'
import './demo.css'
import { mountOnce } from './root'
import { Compare, Film } from './DemoApp'

mountOnce(FILM_MODE ? <Film /> : <Compare />)
