const { getDefaultConfig } = require('expo/metro-config')
const { withMiniEditor } = require('@qbeka/mini-editor/metro')

module.exports = withMiniEditor(getDefaultConfig(__dirname))
