export interface ModelSelection {
  providerId: string
  modelId: string
}

export interface SelectionActionItem {
  id: string
  name: string
  enabled: boolean
  isBuiltIn: boolean
  icon?: string
  prompt?: string
  searchEngine?: string
  model?: ModelSelection
}

export interface SelectionSettings {
  enabled: boolean
  triggerMode: 'selected' | 'ctrlkey' | 'shortcut'
  shortcut: string
  ctrlLongPressMs?: number
  screenshotEnabled?: boolean
  screenshotShortcut?: string
  compact: boolean
  autoClose: boolean
  autoPin: boolean
  followToolbar: boolean
  rememberWinSize: boolean
  actionWindowOpacity: number
  windowWidth: number
  windowHeight: number
  filterMode: 'default' | 'blacklist' | 'whitelist'
  filterList: string[]
  defaultModel?: ModelSelection
  translateModel?: ModelSelection
  actionItems: SelectionActionItem[]
}

export interface GeneralSettings {
  theme: 'system' | 'light' | 'dark'
  language: 'zh-CN' | 'en-US'
  autostart: boolean
  startMinimized: boolean
  proxyUrl: string
}

export interface TranslateSettings {
  preferredLang: string
  alterLang: string
}

export interface ModelConfig {
  id: string
  name: string
  enableWebSearch?: boolean
}

export type ProviderType = 'openai' | 'anthropic' | 'gemini'

export interface ProviderConfig {
  id: string
  name: string
  type: ProviderType
  enabled: boolean
  apiKey: string
  apiHost: string
  models: ModelConfig[]
  isSystem: boolean
}

export interface AppConfig {
  general: GeneralSettings
  selection: SelectionSettings
  translate: TranslateSettings
  providers: ProviderConfig[]
}

export interface ToolbarShowPayload {
  text: string
  programName: string
  x: number
  y: number
}

export interface ActionTriggerPayload {
  sessionId: string
  actionId: string
  actionName: string
  isBuiltIn: boolean
  icon?: string
  prompt?: string
  selectedText: string
  programName: string
  modelProviderId?: string
  modelId?: string
  imageBase64?: string
  imageMime?: string
}

export interface WindowRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenshotPreviewPayload {
  captureId: number
  width: number
  height: number
  cursorX: number
  cursorY: number
  windows: WindowRect[]
}

export interface LlmChunkEvent {
  sessionId: string
  delta: string
  reasoningDelta: string
}

export interface LlmDoneEvent {
  sessionId: string
}

export interface LlmErrorEvent {
  sessionId: string
  message: string
}
