import { useEffect, useRef, useState } from 'react'
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { spring, tune } from '@qbeka/mini-editor'

export default function App() {
  const s = tune('card.spring', spring({ stiffness: 300, damping: 30 }))
  const radius = tune('card.radius', 12, { min: 0, max: 32 })
  const tint = tune('card.tint', '#f4f1ea')
  const [key, setKey] = useState(0)
  const y = useRef(new Animated.Value(0)).current

  useEffect(() => {
    y.setValue(48)
    Animated.spring(y, { toValue: 0, stiffness: s.stiffness, damping: s.damping, mass: s.mass, useNativeDriver: true }).start()
  }, [key, s.stiffness, s.damping, s.mass])

  return (
    <View style={styles.screen}>
      <Text style={styles.h1}>Card</Text>
      <Animated.View testID="card" style={[styles.card, { borderRadius: radius, backgroundColor: tint, transform: [{ translateY: y }] }]}>
        <Text style={styles.title}>Invoice 0142</Text>
        <Text style={styles.amount}>$4,280.00</Text>
      </Animated.View>
      <Pressable style={styles.button} onPress={() => setKey((k) => k + 1)}>
        <Text>Replay</Text>
      </Pressable>
      <StatusBar style="dark" />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fbfaf7', justifyContent: 'center', padding: 32, gap: 24 },
  h1: { fontSize: 20, fontWeight: '600', color: '#1d1c1a' },
  card: { padding: 24, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.12)' },
  title: { fontSize: 15, fontWeight: '600', color: '#1d1c1a' },
  amount: { marginTop: 4, color: '#74726c' },
  button: { alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(0,0,0,0.12)', backgroundColor: '#fff' },
})
