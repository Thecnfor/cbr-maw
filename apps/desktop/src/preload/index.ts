import { contextBridge, ipcRenderer } from 'electron';

const BRIDGE_CONNECT_CHANNEL = 'cbr:bridge:connect';
const BRIDGE_STATUS_CHANNEL = 'cbr:bridge:status';
const WINDOW_CHROME_CHANNEL = 'cbr:window:chrome';
const AUTH_STATE_CHANNEL = 'cbr:auth:state';

const uiFlags = ipcRenderer.sendSync('cbr:desktop:uiFlags') ?? null;

contextBridge.exposeInMainWorld('cbrDesktop', {
  platform: process.platform,
  uiFlags,
  minimize: () => ipcRenderer.invoke('cbr:window:minimize'),
  maximize: () => ipcRenderer.invoke('cbr:window:maximize'),
  close: () => ipcRenderer.invoke('cbr:window:close'),
  hasKey: () => ipcRenderer.invoke('cbr:secrets:hasKey'),
  setWindowChrome: (chrome: { overlayColor: string; overlaySymbolColor: string; backgroundColor: string }) =>
    ipcRenderer.send(WINDOW_CHROME_CHANNEL, chrome),
  copyText: (text: string) => ipcRenderer.invoke('cbr:clipboard:writeText', text),
  auth: {
    getState: () => ipcRenderer.invoke('cbr:auth:getState'),
    login: () => ipcRenderer.invoke('cbr:auth:login'),
    logout: () => ipcRenderer.invoke('cbr:auth:logout'),
    selectWorkspace: (workspaceId: string) => ipcRenderer.invoke('cbr:auth:selectWorkspace', workspaceId),
    subscribe: (listener: (state: unknown) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
      ipcRenderer.on(AUTH_STATE_CHANNEL, handler);
      return () => ipcRenderer.removeListener(AUTH_STATE_CHANNEL, handler);
    },
  },
});

ipcRenderer.on('cbr:menu', (_event, action: string) => {
  window.dispatchEvent(new CustomEvent('cbr:menu', { detail: action }));
});

ipcRenderer.on('cbr:ui:command', (_event, cmd: unknown) => {
  window.dispatchEvent(new CustomEvent('cbr:ui:command', { detail: cmd }));
});

ipcRenderer.on(BRIDGE_STATUS_CHANNEL, (_event, payload: { status?: string } | null) => {
  const status = payload?.status ?? 'unknown';
  window.dispatchEvent(new CustomEvent('cbr:bridge:status', { detail: status }));
});

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.type === 'cbr:orpc:connect' && event.ports?.[0]) {
    ipcRenderer.postMessage(BRIDGE_CONNECT_CHANNEL, null, [event.ports[0]]);
  }
});
