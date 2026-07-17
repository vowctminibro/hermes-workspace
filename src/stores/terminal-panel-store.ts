import { create } from 'zustand'
import { persist } from 'zustand/middleware'

const DEFAULT_PANEL_HEIGHT = 440
const MIN_PANEL_HEIGHT = 100

export type TerminalTabStatus = 'active' | 'idle'
export type TerminalConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'

export type TerminalCursorStyle = 'block' | 'bar' | 'underline'

export type TerminalChatRole = 'user' | 'assistant'

export type TerminalChatAttachmentKind = 'image' | 'text'

export type TerminalChatAttachment = {
  id: string
  kind: TerminalChatAttachmentKind
  name: string
  /** MIME type sniffed from the File or the data URL header. */
  contentType: string
  size: number
  /** For images: a data: URL. For text: the raw text content (no encoding). */
  payload: string
}

export type TerminalChatMessage = {
  id: string
  role: TerminalChatRole
  content: string
  /** True while the assistant message is still streaming chunks in. */
  pending?: boolean
  attachments?: Array<TerminalChatAttachment>
}

export type TerminalTab = {
  id: string
  title: string
  cwd: string
  sessionId: string | null
  status: TerminalTabStatus
  connectionState: TerminalConnectionState
  lastCwd: string | null
}

type TerminalPanelState = {
  isPanelOpen: boolean
  panelHeight: number
  tabs: Array<TerminalTab>
  activeTabId: string
  terminalCounter: number
  audioBell: boolean
  cursorStyle: TerminalCursorStyle
  fontSize: number
  chatPanelVisible: boolean
  chatPanelWidth: number
  chatMessages: Array<TerminalChatMessage>
  setPanelOpen: (isOpen: boolean) => void
  togglePanel: () => void
  setPanelHeight: (height: number) => void
  createTab: (cwd?: string) => string
  closeTab: (tabId: string) => void
  closeAllTabs: () => void
  setActiveTab: (tabId: string) => void
  renameTab: (tabId: string, title: string) => void
  setTabSessionId: (tabId: string, sessionId: string | null) => void
  setTabStatus: (tabId: string, status: TerminalTabStatus) => void
  setTabConnectionState: (
    tabId: string,
    state: TerminalConnectionState,
  ) => void
  setTabLastCwd: (tabId: string, cwd: string) => void
  setAudioBell: (enabled: boolean) => void
  setCursorStyle: (style: TerminalCursorStyle) => void
  setFontSize: (size: number) => void
  setChatPanelVisible: (visible: boolean) => void
  toggleChatPanel: () => void
  setChatPanelWidth: (width: number) => void
  addChatMessage: (message: TerminalChatMessage) => void
  appendToChatMessage: (id: string, chunk: string) => void
  finalizeChatMessage: (id: string) => void
  removeChatMessage: (id: string) => void
  clearChatMessages: () => void
}

const DEFAULT_TERMINAL_FONT_SIZE = 13
const MIN_TERMINAL_FONT_SIZE = 10
const MAX_TERMINAL_FONT_SIZE = 24
const DEFAULT_CHAT_PANEL_WIDTH = 380
const MIN_CHAT_PANEL_WIDTH = 280
const MAX_CHAT_PANEL_WIDTH = 720
const MAX_PERSISTED_CHAT_MESSAGES = 50

function stripAttachmentPayloadsForPersist(
  messages: Array<TerminalChatMessage>,
): Array<TerminalChatMessage> {
  return messages.map((msg) => {
    if (!msg.attachments || msg.attachments.length === 0) return msg
    // Drop heavy payloads (image data URLs / raw text) before persisting —
    // keep metadata so attachment chips still render in restored history.
    // localStorage has a ~5–10MB quota and image attachments alone can blow it.
    return {
      ...msg,
      attachments: msg.attachments.map((att) => ({ ...att, payload: '' })),
    }
  })
}

function createDefaultTab(counter: number, cwd = '~'): TerminalTab {
  return {
    id: crypto.randomUUID(),
    title: `Terminal ${counter}`,
    cwd,
    sessionId: null,
    status: 'idle',
    connectionState: 'connecting',
    lastCwd: null,
  }
}

export const useTerminalPanelStore = create<TerminalPanelState>()(
  persist(
    (set, get) => ({
      isPanelOpen: false,
      panelHeight: DEFAULT_PANEL_HEIGHT,
      tabs: [createDefaultTab(1)],
      activeTabId: '',
      terminalCounter: 1,
      audioBell: false,
      cursorStyle: 'block',
      fontSize: DEFAULT_TERMINAL_FONT_SIZE,
      chatPanelVisible: false,
      chatPanelWidth: DEFAULT_CHAT_PANEL_WIDTH,
      chatMessages: [],
      setPanelOpen: function setPanelOpen(isOpen: boolean) {
        set({ isPanelOpen: isOpen })
      },
      togglePanel: function togglePanel() {
        set((state) => ({ isPanelOpen: !state.isPanelOpen }))
      },
      setPanelHeight: function setPanelHeight(height: number) {
        const clamped = Math.max(MIN_PANEL_HEIGHT, Math.round(height))
        set({ panelHeight: clamped })
      },
      createTab: function createTab(cwd = '~') {
        const { terminalCounter } = get()
        const nextCounter = terminalCounter + 1
        const tab = createDefaultTab(nextCounter, cwd)
        set((state) => ({
          tabs: [...state.tabs, tab],
          activeTabId: tab.id,
          terminalCounter: nextCounter,
          isPanelOpen: true,
        }))
        return tab.id
      },
      closeTab: function closeTab(tabId: string) {
        set((state) => {
          const nextTabs = state.tabs.filter((tab) => tab.id !== tabId)
          if (nextTabs.length === 0) {
            const fallbackTab = createDefaultTab(state.terminalCounter + 1)
            return {
              tabs: [fallbackTab],
              activeTabId: fallbackTab.id,
              terminalCounter: state.terminalCounter + 1,
              isPanelOpen: false,
            }
          }
          const activeTabId =
            state.activeTabId === tabId ? nextTabs[0].id : state.activeTabId
          return {
            tabs: nextTabs,
            activeTabId,
          }
        })
      },
      closeAllTabs: function closeAllTabs() {
        set((state) => {
          const fallbackTab = createDefaultTab(state.terminalCounter + 1)
          return {
            tabs: [fallbackTab],
            activeTabId: fallbackTab.id,
            terminalCounter: state.terminalCounter + 1,
            isPanelOpen: false,
          }
        })
      },
      setActiveTab: function setActiveTab(tabId: string) {
        set({ activeTabId: tabId })
      },
      renameTab: function renameTab(tabId: string, title: string) {
        const trimmed = title.trim()
        if (!trimmed) return
        set((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.id === tabId ? { ...tab, title: trimmed } : tab,
          ),
        }))
      },
      setTabSessionId: function setTabSessionId(
        tabId: string,
        sessionId: string | null,
      ) {
        set((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.id === tabId ? { ...tab, sessionId } : tab,
          ),
        }))
      },
      setTabStatus: function setTabStatus(
        tabId: string,
        status: TerminalTabStatus,
      ) {
        set((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.id === tabId ? { ...tab, status } : tab,
          ),
        }))
      },
      setTabConnectionState: function setTabConnectionState(
        tabId: string,
        connectionState: TerminalConnectionState,
      ) {
        set((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.id === tabId ? { ...tab, connectionState } : tab,
          ),
        }))
      },
      setTabLastCwd: function setTabLastCwd(tabId: string, cwd: string) {
        const trimmed = cwd.trim()
        if (!trimmed) return
        set((state) => ({
          tabs: state.tabs.map((tab) =>
            tab.id === tabId ? { ...tab, lastCwd: trimmed } : tab,
          ),
        }))
      },
      setAudioBell: function setAudioBell(enabled: boolean) {
        set({ audioBell: enabled })
      },
      setCursorStyle: function setCursorStyle(style: TerminalCursorStyle) {
        set({ cursorStyle: style })
      },
      setFontSize: function setFontSize(size: number) {
        const clamped = Math.max(
          MIN_TERMINAL_FONT_SIZE,
          Math.min(MAX_TERMINAL_FONT_SIZE, Math.round(size)),
        )
        set({ fontSize: clamped })
      },
      setChatPanelVisible: function setChatPanelVisible(visible: boolean) {
        set({ chatPanelVisible: visible })
      },
      toggleChatPanel: function toggleChatPanel() {
        set((state) => ({ chatPanelVisible: !state.chatPanelVisible }))
      },
      setChatPanelWidth: function setChatPanelWidth(width: number) {
        const clamped = Math.max(
          MIN_CHAT_PANEL_WIDTH,
          Math.min(MAX_CHAT_PANEL_WIDTH, Math.round(width)),
        )
        set({ chatPanelWidth: clamped })
      },
      addChatMessage: function addChatMessage(message: TerminalChatMessage) {
        set((state) => ({ chatMessages: [...state.chatMessages, message] }))
      },
      appendToChatMessage: function appendToChatMessage(
        id: string,
        chunk: string,
      ) {
        set((state) => ({
          chatMessages: state.chatMessages.map((msg) =>
            msg.id === id ? { ...msg, content: msg.content + chunk } : msg,
          ),
        }))
      },
      finalizeChatMessage: function finalizeChatMessage(id: string) {
        set((state) => ({
          chatMessages: state.chatMessages.map((msg) =>
            msg.id === id ? { ...msg, pending: false } : msg,
          ),
        }))
      },
      removeChatMessage: function removeChatMessage(id: string) {
        set((state) => ({
          chatMessages: state.chatMessages.filter((msg) => msg.id !== id),
        }))
      },
      clearChatMessages: function clearChatMessages() {
        set({ chatMessages: [] })
      },
    }),
    {
      name: 'terminal-panel-state',
      version: 1,
      // Bump a previously-persisted small height up to the new taller default
      // (users who had set it larger keep their choice).
      migrate: function migrate(persisted: unknown, _version: number): TerminalPanelState {
        const s = (persisted ?? {}) as Partial<TerminalPanelState>
        if (typeof s.panelHeight === 'number' && s.panelHeight < DEFAULT_PANEL_HEIGHT) {
          s.panelHeight = DEFAULT_PANEL_HEIGHT
        }
        return s as TerminalPanelState
      },
      partialize: function partialize(state) {
        return {
          isPanelOpen: state.isPanelOpen,
          panelHeight: state.panelHeight,
          // Strip runtime-only connectionState before persisting; it must
          // reset to 'connecting' on every fresh page load.
          tabs: state.tabs.map(({ connectionState: _drop, ...rest }) => rest),
          activeTabId: state.activeTabId,
          terminalCounter: state.terminalCounter,
          audioBell: state.audioBell,
          cursorStyle: state.cursorStyle,
          fontSize: state.fontSize,
          chatPanelVisible: state.chatPanelVisible,
          chatPanelWidth: state.chatPanelWidth,
          chatMessages: stripAttachmentPayloadsForPersist(
            state.chatMessages.slice(-MAX_PERSISTED_CHAT_MESSAGES),
          ),
        }
      },
      onRehydrateStorage: function onRehydrateStorage() {
        return function onHydrated(state) {
          if (!state) return
          if (state.tabs.length === 0) {
            const fallback = createDefaultTab(state.terminalCounter + 1)
            state.tabs = [fallback]
            state.activeTabId = fallback.id
            state.terminalCounter += 1
            return
          }
          const activeExists = state.tabs.some(
            (tab) => tab.id === state.activeTabId,
          )
          if (!activeExists) {
            state.activeTabId = state.tabs[0].id
          }
          // Persisted tabs from older versions of the store may lack
          // connectionState/lastCwd. Re-hydrate them with safe defaults.
          state.tabs = state.tabs.map((tab) => ({
            ...tab,
            connectionState: 'connecting',
            lastCwd: tab.lastCwd ?? null,
          }))
          // Any message that was mid-stream when the page was closed should
          // come back finalized — otherwise the loading spinner sticks forever.
          if (Array.isArray(state.chatMessages)) {
            state.chatMessages = state.chatMessages.map((msg) =>
              msg.pending ? { ...msg, pending: false } : msg,
            )
          } else {
            state.chatMessages = []
          }
        }
      },
    },
  ),
)

export {
  DEFAULT_PANEL_HEIGHT,
  MIN_PANEL_HEIGHT,
  DEFAULT_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  DEFAULT_CHAT_PANEL_WIDTH,
  MIN_CHAT_PANEL_WIDTH,
  MAX_CHAT_PANEL_WIDTH,
}
