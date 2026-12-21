import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/noto-sans-sc'
import '@/styles/index.css'

const SettingsApp = lazy(() =>
  import('@/windows/main/SettingsApp').then((m) => ({ default: m.SettingsApp }))
)
const ToolbarApp = lazy(() =>
  import('@/windows/toolbar/ToolbarApp').then((m) => ({ default: m.ToolbarApp }))
)
const ActionWindow = lazy(() =>
  import('@/windows/action/ActionWindow').then((m) => ({ default: m.ActionWindow }))
)
const ScreenshotOverlay = lazy(() =>
  import('@/windows/screenshot/ScreenshotOverlay').then((m) => ({ default: m.ScreenshotOverlay }))
)
const LongshotWindow = lazy(() =>
  import('@/windows/longshot/LongshotWindow').then((m) => ({ default: m.LongshotWindow }))
)

const params = new URLSearchParams(window.location.search)
const windowKind = params.get('window') || 'main'

function renderApp() {
  switch (windowKind) {
    case 'toolbar':
      return <ToolbarApp />
    case 'action':
      return <ActionWindow />
    case 'screenshot':
      return <ScreenshotOverlay />
    case 'longshot':
      return <LongshotWindow />
    default:
      return <SettingsApp />
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>{renderApp()}</Suspense>
  </StrictMode>
)
