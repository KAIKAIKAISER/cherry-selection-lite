import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import 'misans/lib/Normal/MiSansVF.min.css'
import '@/styles/index.css'
import { ActionWindow } from '@/windows/action/ActionWindow'
import { SettingsApp } from '@/windows/main/SettingsApp'
import { ToolbarApp } from '@/windows/toolbar/ToolbarApp'

const params = new URLSearchParams(window.location.search)
const windowKind = params.get('window') || 'main'

function renderApp() {
  switch (windowKind) {
    case 'toolbar':
      return <ToolbarApp />
    case 'action':
      return <ActionWindow />
    default:
      return <SettingsApp />
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode>{renderApp()}</StrictMode>)
